-- 1단계: 회원과 접근 규칙. 서버에는 stage1_members_and_access, stage1_grants_and_seed 두 번에 나눠 적용했다.
-- 실제 회원 이름을 넣는 줄은 공개 저장소에 두지 않으려고 여기서 뺐다(서버 DB에만 있음).

create schema if not exists app;
grant usage on schema app to authenticated;

create table public.members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  username text unique check (username is null or username ~ '^[a-z0-9_]{3,20}$'),
  name text not null check (char_length(name) between 1 and 20),
  role text not null default 'member' check (role in ('admin','member')),
  status text not null default 'pending' check (status in ('pending','active','inactive')),
  sort_order int not null default 100,
  color text,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  left_at timestamptz
);
comment on table public.members is '모임 회원. user_id가 비어 있으면 아직 가입하지 않은 회원(관리자가 추가).';
create index members_status_idx on public.members(status);

create or replace function app.is_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = (select auth.uid()) and m.status = 'active');
$$;

create or replace function app.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m
                 where m.user_id = (select auth.uid()) and m.status = 'active' and m.role = 'admin');
$$;

create or replace function app.my_member_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.id from public.members m where m.user_id = (select auth.uid()) and m.status = 'active' limit 1;
$$;

revoke all on function app.is_active() from public;
revoke all on function app.is_admin() from public;
revoke all on function app.my_member_id() from public;
grant execute on function app.is_active() to authenticated;
grant execute on function app.is_admin() to authenticated;
grant execute on function app.my_member_id() to authenticated;

alter table public.members enable row level security;

-- 승인된 회원은 전체를, 그 밖의 로그인 사용자는 자기 줄만 읽는다.
create policy members_select on public.members for select to authenticated
  using ((select app.is_active()) or user_id = (select auth.uid()));
create policy members_insert_admin on public.members for insert to authenticated
  with check ((select app.is_admin()));
create policy members_update_admin on public.members for update to authenticated
  using ((select app.is_admin())) with check ((select app.is_admin()));
-- 가입한 적 없는 줄만 지울 수 있다(기록 보존).
create policy members_delete_admin on public.members for delete to authenticated
  using ((select app.is_admin()) and user_id is null);

-- 총무가 한 명도 남지 않게 되는 변경을 막는다.
create or replace function app.guard_last_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'UPDATE' and old.role = 'admin' and old.status = 'active'
        and (new.role <> 'admin' or new.status <> 'active'))
     or (tg_op = 'DELETE' and old.role = 'admin' and old.status = 'active') then
    if not exists (select 1 from public.members m
                   where m.role = 'admin' and m.status = 'active' and m.id <> old.id) then
      raise exception 'last_admin' using errcode = 'P0001';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger members_guard_last_admin before update or delete on public.members
  for each row execute function app.guard_last_admin();

-- 가입 승인. p_link를 주면 이미 있는(가입 전) 회원 줄에 계정을 붙인다.
create or replace function public.approve_member(p_pending uuid, p_link uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_p public.members;
  v_l public.members;
begin
  if not (select app.is_admin()) then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  select * into v_p from public.members where id = p_pending and status = 'pending' for update;
  if not found then raise exception 'not_pending' using errcode = 'P0001'; end if;
  if p_link is null then
    update public.members set status = 'active', approved_at = now() where id = p_pending;
    return p_pending;
  end if;
  select * into v_l from public.members where id = p_link and user_id is null for update;
  if not found then raise exception 'link_target_invalid' using errcode = 'P0001'; end if;
  delete from public.members where id = p_pending;
  update public.members
     set user_id = v_p.user_id, username = v_p.username, status = 'active', approved_at = now(), left_at = null
   where id = p_link;
  return p_link;
end;
$$;

revoke all on function public.approve_member(uuid, uuid) from public, anon;
grant execute on function public.approve_member(uuid, uuid) to authenticated;

-- 로그인하지 않은 접근은 표를 전혀 만지지 못하게 한다.
revoke all on public.members from anon;
revoke truncate, references, trigger on public.members from authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, public;
