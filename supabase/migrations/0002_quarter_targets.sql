-- 분기별 목표 몸무게. 서버에는 stage2_quarter_targets 로 적용했다.
-- 측정값이 목표보다 낮으면(미만) 그 주 벌금이 면제된다. 실제 목표 값은 서버 DB에만 있다.

create table public.quarter_targets (
  member_id uuid not null references public.members(id) on delete cascade,
  year int not null check (year between 2023 and 2100),
  quarter int not null check (quarter between 1 and 4),
  target_kg numeric(5,2) not null check (target_kg between 30 and 200),
  updated_by uuid references public.members(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (member_id, year, quarter)
);
create index quarter_targets_period_idx on public.quarter_targets(year, quarter);
create index quarter_targets_updated_by_idx on public.quarter_targets(updated_by);
alter table public.quarter_targets enable row level security;

-- 읽기는 승인된 회원 모두. 본인은 그 분기 목표를 처음 한 번 넣을 수 있고, 고치고 지우는 것은 총무만.
create policy qt_select on public.quarter_targets for select to authenticated
  using ((select app.is_active()));
create policy qt_insert on public.quarter_targets for insert to authenticated
  with check ((select app.is_admin()) or member_id = (select app.my_member_id()));
create policy qt_update_admin on public.quarter_targets for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
create policy qt_delete_admin on public.quarter_targets for delete to authenticated
  using ((select app.is_admin()));

-- 누가 언제 바꿨는지 서버가 직접 적는다.
create or replace function app.stamp_target() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_by := (select app.my_member_id());
  new.updated_at := now();
  return new;
end;
$$;
create trigger quarter_targets_stamp before insert or update on public.quarter_targets
  for each row execute function app.stamp_target();
