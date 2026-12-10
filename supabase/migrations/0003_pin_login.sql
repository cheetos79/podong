-- 로그인 방식을 "휴대폰 번호 뒷 4자리"로 바꾼다. 서버에는 stage2_pin_login 으로 적용했다.
-- 번호는 암호화한 값만 서버 DB에 두고, 공개 저장소와 화면 코드에는 넣지 않는다.

create extension if not exists pgcrypto with schema extensions;

-- 회원별 번호(해시). 바깥 API로는 읽을 수 없다.
create table app.member_pins (
  member_id uuid primary key references public.members(id) on delete cascade,
  pin_hash text not null,
  updated_at timestamptz not null default now()
);

-- 번호 입력 기록. 틀린 횟수를 세어 잠그는 데 쓴다.
create table app.login_attempts (
  id bigint generated always as identity primary key,
  ip text,
  ok boolean not null,
  at timestamptz not null default now()
);
create index login_attempts_at_idx on app.login_attempts(at);

alter table app.member_pins enable row level security;
alter table app.login_attempts enable row level security;
revoke all on app.member_pins from public, anon, authenticated;
revoke all on app.login_attempts from public, anon, authenticated;

alter table public.members add column pin_set_at timestamptz;

-- 가입 신청·승인 흐름은 없앤다.
drop function if exists public.approve_member(uuid, uuid);

-- 번호 확인. 서버 기능(member-api)만 부를 수 있다.
-- 잠금 기준: 같은 곳에서 15분에 5번, 전체 1시간에 15번, 전체 하루에 40번 틀리면 잠긴다.
create or replace function public.pin_login_check(p_pin text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ip int;
  v_hour int;
  v_day int;
  v_id uuid;
  v_user uuid;
begin
  select count(*) filter (where ip = p_ip and at > now() - interval '15 minutes'),
         count(*) filter (where at > now() - interval '1 hour'),
         count(*)
    into v_ip, v_hour, v_day
    from app.login_attempts
   where not ok and at > now() - interval '24 hours';
  if v_ip >= 5 or v_hour >= 15 or v_day >= 40 then
    return jsonb_build_object('ok', false, 'code', 'locked');
  end if;

  if p_pin is not null and p_pin ~ '^[0-9]{4}$' then
    select m.id, m.user_id into v_id, v_user
      from app.member_pins p
      join public.members m on m.id = p.member_id
     where m.status = 'active' and p.pin_hash = extensions.crypt(p_pin, p.pin_hash)
     limit 1;
  end if;

  if v_id is null then
    insert into app.login_attempts(ip, ok) values (p_ip, false);
    return jsonb_build_object('ok', false, 'code', 'bad_pin');
  end if;

  insert into app.login_attempts(ip, ok) values (p_ip, true);
  delete from app.login_attempts where at < now() - interval '60 days';
  return jsonb_build_object('ok', true, 'member_id', v_id, 'user_id', v_user);
end;
$$;
revoke all on function public.pin_login_check(text, text) from public, anon, authenticated;
grant execute on function public.pin_login_check(text, text) to service_role;

-- 번호 정하기·바꾸기(총무). 다른 회원과 같은 번호는 쓸 수 없다.
create or replace function public.set_member_pin(p_member uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (select app.is_admin()) then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception 'bad_pin' using errcode = 'P0001';
  end if;
  if exists (select 1 from app.member_pins p
              where p.member_id <> p_member and p.pin_hash = extensions.crypt(p_pin, p.pin_hash)) then
    raise exception 'pin_taken' using errcode = 'P0001';
  end if;
  insert into app.member_pins(member_id, pin_hash)
  values (p_member, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
  on conflict (member_id) do update set pin_hash = excluded.pin_hash, updated_at = now();
  update public.members set pin_set_at = now() where id = p_member;
end;
$$;
revoke all on function public.set_member_pin(uuid, text) from public, anon;
grant execute on function public.set_member_pin(uuid, text) to authenticated;

-- 회원 추가(총무). 이름과 번호만 넣으면 승인 없이 바로 쓸 수 있다.
create or replace function public.add_member_with_pin(p_name text, p_pin text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not (select app.is_admin()) then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  insert into public.members(name, status, role, approved_at)
  values (btrim(p_name), 'active', 'member', now())
  returning id into v_id;
  perform public.set_member_pin(v_id, p_pin);
  return v_id;
end;
$$;
revoke all on function public.add_member_with_pin(text, text) from public, anon;
grant execute on function public.add_member_with_pin(text, text) to authenticated;

-- 최근에 번호를 틀린 횟수(총무가 이상한 접근을 알아챌 수 있게).
create or replace function public.login_failures(p_days int default 7) returns int
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select app.is_admin()) then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return (select count(*) from app.login_attempts
           where not ok and at > now() - make_interval(days => greatest(1, least(p_days, 60))));
end;
$$;
revoke all on function public.login_failures(int) from public, anon;
grant execute on function public.login_failures(int) to authenticated;
