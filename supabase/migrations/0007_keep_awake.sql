-- 멈춤 방지용 조회. 무료 저장소는 한동안 사용이 적으면 멈춘다(2026-12-28에 실제로 멈췄다).
-- GitHub 의 예약 작업(.github/workflows/keep-awake.yml)이 매일 이 함수를 불러 멈추지 않게 한다.
-- 서버에는 keep_awake 로 적용했다.

-- 자료는 읽지 않고 살아 있다는 답만 돌려준다. 그래서 들어오지 않은 사람(anon)도 부를 수 있게 둔다.
create function public.keep_awake() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('ok', true);
$$;

revoke all on function public.keep_awake() from public;
grant execute on function public.keep_awake() to anon, authenticated;
