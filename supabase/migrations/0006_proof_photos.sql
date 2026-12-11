-- 사진 인증: 체중계 사진과 걸음수 화면을 보관하고, 자동으로 읽은 값을 함께 적어 둔다.
-- 서버에는 proof_photos 로 적용했다. 올리기와 읽기는 서버 기능(proof-api)이 맡는다.

-- 사진 보관함. 공개 주소가 없고, 들어온 회원만 잠깐 쓰는 주소를 받아서 본다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 읽기 규칙만 둔다. 올리기·바꾸기·지우기는 서버 기능만 한다.
create policy proofs_select on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and (select app.is_active()));

-- 한 사람의 한 주에 종류별로 사진 한 장. 다시 올리면 바뀐다.
create table public.proof_photos (
  member_id uuid not null references public.members(id) on delete restrict,
  week_start date not null check (extract(isodow from week_start) = 1),
  kind text not null check (kind in ('weight','steps')),
  path text not null,
  bytes int not null check (bytes > 0),
  -- ok: 읽음, unsure: 읽었지만 확실하지 않음, unreadable: 못 읽음, wrong_kind: 다른 사진,
  -- no_reader: 자동 읽기가 꺼져 있음, error: 읽는 중 오류
  read_status text not null check (read_status in ('ok','unsure','unreadable','wrong_kind','no_reader','error')),
  read_value numeric(9,2),
  read_detail jsonb,
  uploaded_by uuid references public.members(id) on delete set null,
  uploaded_at timestamptz not null default now(),
  primary key (member_id, week_start, kind)
);
create index proof_photos_uploaded_by_idx on public.proof_photos(uploaded_by);

alter table public.proof_photos enable row level security;
create policy proof_photos_select on public.proof_photos for select to authenticated
  using ((select app.is_active()));
revoke all on public.proof_photos from anon, authenticated;
grant select on public.proof_photos to authenticated;
grant all on public.proof_photos to service_role;

-- 자동 읽기를 부른 기록. 하루 횟수를 세는 데만 쓴다. 바깥 API로는 읽을 수 없다.
create table app.proof_reads (
  id bigint generated always as identity primary key,
  member_id uuid not null,
  at timestamptz not null default now()
);
create index proof_reads_at_idx on app.proof_reads(at);
alter table app.proof_reads enable row level security;
revoke all on app.proof_reads from public, anon, authenticated;

-- 자동 읽기를 해도 되는지 확인하고, 되면 한 번 쓴 것으로 적는다. 서버 기능(proof-api)만 부를 수 있다.
-- 한 사람 하루 40번, 모두 합쳐 하루 150번까지.
create or replace function public.proof_read_check(p_member uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_mine int;
  v_all int;
begin
  select count(*) filter (where member_id = p_member), count(*)
    into v_mine, v_all
    from app.proof_reads
   where at > now() - interval '24 hours';
  if v_mine >= 40 or v_all >= 150 then
    return false;
  end if;
  insert into app.proof_reads(member_id) values (p_member);
  delete from app.proof_reads where at < now() - interval '30 days';
  return true;
end;
$$;
revoke all on function public.proof_read_check(uuid) from public, anon, authenticated;
grant execute on function public.proof_read_check(uuid) to service_role;
