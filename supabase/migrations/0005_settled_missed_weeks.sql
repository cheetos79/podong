-- 판정 보기 고침.
-- 옮겨 온 기록 가운데 "몸무게가 없는 주"가 앞에 있으면 그 뒤 주를 모두 판정 대기로 두었는데,
-- 총무 판정이 이미 붙은 주(안 잰 주를 벌금·면제로 정리한 경우)는 정리가 끝난 것이므로 막지 않는다.
-- 몸무게도 없고 판정도 없는 주가 앞에 있을 때만 판정 대기로 둔다.
create or replace view public.measurement_results with (security_invoker = true) as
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
         when exists (select 1 from public.measurements p
                       where p.member_id = b.member_id and p.year = b.year and p.quarter = b.quarter
                         and p.measured_on < b.measured_on
                         and p.weight_kg is null and p.source = 'import'
                         and p.ruling is null)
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
