-- 2단계: 몸무게 기록, 자동 판정, 쉬는 주, 벌금 장부. 서버에는 stage2_records_and_ledger 로 적용했다.

-- 이번 주 월요일(한국 시간).
create or replace function app.this_monday() returns date
language sql stable set search_path = '' as $$
  select d - (extract(isodow from d)::int - 1)
    from (select (now() at time zone 'Asia/Seoul')::date as d) s;
$$;
grant execute on function app.this_monday() to authenticated;

-- 한 사람의 한 주 기록. 몸무게가 비어 있으면 그 주에 재지 못한 것이다.
create table public.measurements (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete restrict,
  measured_on date not null,
  week_start date generated always as (measured_on - (extract(isodow from measured_on)::int - 1)) stored,
  -- 판정에 쓰는 분기. 보통은 측정일의 분기이고, 예전 장부처럼 분기 마감 측정이 다음 달로 넘어간 경우만 다르다.
  year int not null check (year between 2023 and 2100),
  quarter int not null check (quarter between 1 and 4),
  weight_kg numeric(5,2) check (weight_kg between 30 and 250),
  steps int check (steps between 0 and 1000000),
  -- 총무가 정했거나 예전 장부에서 옮긴 판정. 비어 있으면 규칙대로 자동 판정한다.
  ruling text check (ruling in ('baseline','pass','exempt_target','exempt_steps','fine','waived')),
  note text check (char_length(note) <= 200),
  source text not null default 'app' check (source in ('app','admin','import')),
  needs_check boolean not null default false,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (member_id, week_start)
);
create index measurements_period_idx on public.measurements(year, quarter, measured_on);
create index measurements_created_by_idx on public.measurements(created_by);

create or replace function app.stamp_measurement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_admin boolean := coalesce((select app.is_admin()), false);
  v_api boolean := (select auth.uid()) is not null;
begin
  -- 총무가 아닌 사람은 자기 몸무게·걸음수·메모만 넣는다. 판정과 분기는 건드리지 못한다.
  if v_api and not v_admin then
    if tg_op = 'INSERT' then
      new.ruling := null;
      new.needs_check := false;
      new.source := 'app';
      new.year := null;
      new.quarter := null;
    else
      new.ruling := old.ruling;
      new.needs_check := old.needs_check;
      new.source := old.source;
      new.year := old.year;
      new.quarter := old.quarter;
    end if;
  elsif v_api and tg_op = 'INSERT' and new.source = 'app' then
    new.source := 'admin';
  end if;
  if new.year is null or new.quarter is null then
    new.year := extract(year from new.measured_on)::int;
    new.quarter := extract(quarter from new.measured_on)::int;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select app.my_member_id()), new.created_by);
  else
    -- 다른 사람으로 바꾸는 것만 막는다(회원 줄이 지워질 때 비워지는 것은 허용).
    if new.created_by is not null then
      new.created_by := old.created_by;
    end if;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger measurements_stamp before insert or update on public.measurements
  for each row execute function app.stamp_measurement();

alter table public.measurements enable row level security;
create policy measurements_select on public.measurements for select to authenticated
  using ((select app.is_active()));
-- 본인은 이번 주 기록만 넣고 고칠 수 있다. 지난 주 기록은 총무가 다룬다.
create policy measurements_insert on public.measurements for insert to authenticated
  with check ((select app.is_admin())
    or (member_id = (select app.my_member_id())
        and measured_on between (select app.this_monday()) and (select app.this_monday()) + 6));
create policy measurements_update on public.measurements for update to authenticated
  using ((select app.is_admin())
    or (member_id = (select app.my_member_id())
        and measured_on between (select app.this_monday()) and (select app.this_monday()) + 6))
  with check ((select app.is_admin())
    or (member_id = (select app.my_member_id())
        and measured_on between (select app.this_monday()) and (select app.this_monday()) + 6));
create policy measurements_delete_admin on public.measurements for delete to authenticated
  using ((select app.is_admin()));

-- 쉬는 주(월요일이 휴일이거나 쉬기로 한 주). 그 주의 월요일 날짜로 적는다.
create table public.rest_weeks (
  week_start date primary key check (extract(isodow from week_start) = 1),
  reason text check (char_length(reason) <= 100),
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index rest_weeks_created_by_idx on public.rest_weeks(created_by);
alter table public.rest_weeks enable row level security;
create policy rest_weeks_select on public.rest_weeks for select to authenticated
  using ((select app.is_active()));
create policy rest_weeks_insert_admin on public.rest_weeks for insert to authenticated
  with check ((select app.is_admin()));
create policy rest_weeks_update_admin on public.rest_weeks for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
create policy rest_weeks_delete_admin on public.rest_weeks for delete to authenticated
  using ((select app.is_admin()));

-- 장부. 벌금은 기록에서 계산하고, 여기에는 그 밖의 돈(넘어온 잔액, 시상금, 지출, 조정)만 적는다.
-- delta_won 은 잔액에 미치는 영향이다(시상금·지출은 음수).
create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  year int not null check (year between 2023 and 2100),
  quarter int not null check (quarter between 1 and 4),
  kind text not null check (kind in ('opening','prize','expense','adjust')),
  member_id uuid references public.members(id) on delete restrict,
  delta_won int not null check (delta_won between -100000000 and 100000000),
  memo text check (char_length(memo) <= 200),
  needs_check boolean not null default false,
  created_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now(),
  check (kind not in ('prize','expense') or delta_won <= 0)
);
create index ledger_entries_period_idx on public.ledger_entries(year, quarter, entry_date);
create index ledger_entries_member_idx on public.ledger_entries(member_id);
create index ledger_entries_created_by_idx on public.ledger_entries(created_by);
alter table public.ledger_entries enable row level security;
create policy ledger_select on public.ledger_entries for select to authenticated
  using ((select app.is_active()));
create policy ledger_insert_admin on public.ledger_entries for insert to authenticated
  with check ((select app.is_admin()));
create policy ledger_update_admin on public.ledger_entries for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
create policy ledger_delete_admin on public.ledger_entries for delete to authenticated
  using ((select app.is_admin()));

create or replace function app.stamp_creator() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := coalesce((select app.my_member_id()), new.created_by);
  return new;
end;
$$;
create trigger rest_weeks_stamp before insert on public.rest_weeks
  for each row execute function app.stamp_creator();
create trigger ledger_entries_stamp before insert on public.ledger_entries
  for each row execute function app.stamp_creator();

-- 판정. 총무 판정(ruling)이 있으면 그것을 쓰고, 없으면 규칙대로 계산한다.
--   기준(baseline): 그 분기의 첫 측정
--   통과(pass): 그 분기에 그때까지 잰 가장 낮은 몸무게 이하
--   목표 면제(exempt_target): 더 높지만 분기 목표 몸무게 미만
--   걸음수 면제(exempt_steps): 한 주 걸음수가 기준 이상(2026-06-15 측정부터 10만보, 그 전은 8만보)
--   벌금(fine): 그 밖에 더 높은 경우. 판정 대기(pending): 몸무게가 없고 총무 판정도 없음
create view public.measurement_results with (security_invoker = true) as
with base as (
  select m.*,
         min(m.weight_kg) over (
           partition by m.member_id, m.year, m.quarter
           order by m.measured_on
           rows between unbounded preceding and 1 preceding) as prev_min,
         t.target_kg
    from public.measurements m
    left join public.quarter_targets t
      on t.member_id = m.member_id and t.year = m.year and t.quarter = m.quarter
)
select b.*,
       case
         when b.ruling is not null then b.ruling
         when b.weight_kg is null then 'pending'
         -- 옮겨 온 기록 가운데 몸무게를 모르는 주가 앞에 있으면 분기 최저를 알 수 없으므로 판정 대기로 둔다.
         when exists (select 1 from public.measurements p
                       where p.member_id = b.member_id and p.year = b.year and p.quarter = b.quarter
                         and p.measured_on < b.measured_on
                         and p.weight_kg is null and p.source = 'import'
                         and (p.ruling is null or p.ruling <> 'waived'))
           then 'pending'
         when b.prev_min is null then 'baseline'
         when b.weight_kg <= b.prev_min then 'pass'
         when b.target_kg is not null and b.weight_kg < b.target_kg then 'exempt_target'
         when b.steps is not null
              and b.steps >= case when b.measured_on >= date '2026-06-15' then 100000 else 80000 end
           then 'exempt_steps'
         else 'fine'
       end as verdict
  from base b;

-- 분기별·사람별 요약(벌금 횟수, 시작·마지막·최저 몸무게).
create view public.quarter_summary with (security_invoker = true) as
select r.year, r.quarter, r.member_id,
       count(*) filter (where r.verdict = 'fine' and not r.needs_check) as fines,
       count(*) filter (where r.verdict = 'fine' and r.needs_check) as fines_unconfirmed,
       count(*) filter (where r.needs_check) as to_check,
       count(*) filter (where r.verdict = 'pending') as pending,
       count(r.weight_kg) as weighed,
       (array_agg(r.weight_kg order by r.measured_on) filter (where r.weight_kg is not null))[1] as first_kg,
       (array_agg(r.weight_kg order by r.measured_on desc) filter (where r.weight_kg is not null))[1] as last_kg,
       min(r.weight_kg) as min_kg
  from public.measurement_results r
 group by r.year, r.quarter, r.member_id;

revoke all on public.measurement_results from anon;
revoke all on public.quarter_summary from anon;
grant select on public.measurement_results to authenticated;
grant select on public.quarter_summary to authenticated;
