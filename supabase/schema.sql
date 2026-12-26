-- STDinternship production schema
-- Run this entire file in Supabase Dashboard -> SQL Editor.

create extension if not exists pgcrypto;

do $$ begin
  create type public.user_role as enum ('student', 'teacher', 'admin');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.report_status as enum ('pending', 'approved', 'revision');
exception when duplicate_object then null;
end $$;

create table if not exists public.departments (
  name text primary key,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  name text not null check (char_length(trim(name)) between 1 and 80),
  department text references public.departments(name) on update cascade on delete set null,
  role public.user_role not null default 'student',
  workplace text,
  workplace_map text,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  date date not null,
  hours numeric(4,1) not null check (hours > 0 and hours <= 24),
  location text not null,
  detail text not null,
  image_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  week smallint not null check (week between 1 and 16),
  summary text not null,
  link text,
  status public.report_status not null default 'pending',
  feedback text,
  submitted_at timestamptz not null default now()
);

insert into public.departments (name) values
  ('เทคโนโลยีธุรกิจดิจิทัล'), ('คอมพิวเตอร์กราฟิก'), ('การโรงแรม'),
  ('การบัญชี'), ('การตลาด'), ('การเลขานุการ'), ('สามัญสัมพันธ์'), ('ภาษาต่างประเทศ')
on conflict (name) do nothing;

-- New Auth users automatically receive a student profile.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, name, department)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)),
    nullif(new.raw_user_meta_data ->> 'department', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Helper used by RLS without recursively querying profiles through a policy.
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to authenticated;

-- Prevent non-admins from promoting themselves or changing their email.
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is not null then
    if new.role is distinct from old.role and public.current_user_role() <> 'admin' then
      raise exception 'not authorized to change role';
    end if;
    if new.email is distinct from old.email and public.current_user_role() <> 'admin' then
      raise exception 'not authorized to change email';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_fields on public.profiles;
create trigger protect_profile_fields
before update on public.profiles
for each row execute procedure public.protect_profile_fields();

-- Admin-only account deletion (also clears auth.users).
create or replace function public.admin_delete_user(target_id uuid)
returns void
language plpgsql
security definer set search_path = public, auth
as $$
begin
  if public.current_user_role() <> 'admin' then
    raise exception 'not authorized';
  end if;
  if target_id = auth.uid() then
    raise exception 'cannot delete yourself';
  end if;
  delete from auth.users where id = target_id;
end;
$$;

revoke all on function public.admin_delete_user(uuid) from public;
grant execute on function public.admin_delete_user(uuid) to authenticated;

alter table public.departments enable row level security;
alter table public.profiles enable row level security;
alter table public.logs enable row level security;
alter table public.reports enable row level security;

-- Departments are needed on the public registration screen.
drop policy if exists "anyone can read departments" on public.departments;
create policy "anyone can read departments" on public.departments
for select to anon, authenticated using (true);

drop policy if exists "admins can manage departments" on public.departments;
create policy "admins can manage departments" on public.departments
for all to authenticated using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

drop policy if exists "users can read permitted profiles" on public.profiles;
create policy "users can read permitted profiles" on public.profiles
for select to authenticated
using (id = auth.uid() or public.current_user_role() in ('teacher', 'admin'));

drop policy if exists "users can update permitted profiles" on public.profiles;
create policy "users can update permitted profiles" on public.profiles
for update to authenticated
using (id = auth.uid() or public.current_user_role() = 'admin')
with check (id = auth.uid() or public.current_user_role() = 'admin');

drop policy if exists "admin deletes profiles" on public.profiles;
create policy "admin deletes profiles" on public.profiles
for delete to authenticated using (public.current_user_role() = 'admin');

drop policy if exists "students manage own logs" on public.logs;
create policy "students manage own logs" on public.logs
for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "staff read all logs" on public.logs;
create policy "staff read all logs" on public.logs
for select to authenticated using (public.current_user_role() in ('teacher', 'admin'));

drop policy if exists "admin deletes logs" on public.logs;
create policy "admin deletes logs" on public.logs
for delete to authenticated using (public.current_user_role() = 'admin');

drop policy if exists "students read own reports" on public.reports;
create policy "students read own reports" on public.reports
for select to authenticated using (user_id = auth.uid());

drop policy if exists "students insert own reports" on public.reports;
create policy "students insert own reports" on public.reports
for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "students delete own reports" on public.reports;
create policy "students delete own reports" on public.reports
for delete to authenticated using (user_id = auth.uid());

drop policy if exists "staff read all reports" on public.reports;
create policy "staff read all reports" on public.reports
for select to authenticated using (public.current_user_role() in ('teacher', 'admin'));

drop policy if exists "staff update reports" on public.reports;
create policy "staff update reports" on public.reports
for update to authenticated
using (public.current_user_role() in ('teacher', 'admin'))
with check (public.current_user_role() in ('teacher', 'admin'));

drop policy if exists "admin deletes reports" on public.reports;
create policy "admin deletes reports" on public.reports
for delete to authenticated using (public.current_user_role() = 'admin');

-- Table grants are separate from RLS. Supabase's anon/authenticated roles
-- still need explicit privileges before RLS policies are evaluated.
grant usage on schema public to anon, authenticated;
grant select on public.departments to anon;
grant select, insert, update, delete on public.departments to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.logs to authenticated;
grant select, insert, update, delete on public.reports to authenticated;
grant execute on function public.current_user_role() to authenticated;
grant execute on function public.admin_delete_user(uuid) to authenticated;

-- Storage bucket for work-log / profile images (public URLs, random object names).
insert into storage.buckets (id, name, public)
values ('internship-files', 'internship-files', true)
on conflict (id) do update set public = true;

drop policy if exists "authenticated can upload internship files" on storage.objects;
create policy "authenticated can upload internship files" on storage.objects
for insert to authenticated with check (bucket_id = 'internship-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "anyone can read internship files" on storage.objects;
create policy "anyone can read internship files" on storage.objects
for select to anon, authenticated using (bucket_id = 'internship-files');

drop policy if exists "users can delete own internship files" on storage.objects;
create policy "users can delete own internship files" on storage.objects
for delete to authenticated using (bucket_id = 'internship-files' and ((storage.foldername(name))[1] = auth.uid()::text or public.current_user_role() = 'admin'));

-- Promote the first admin / teachers manually in Supabase SQL Editor:
-- update public.profiles set role = 'admin' where email = 'your-email@example.com';
-- update public.profiles set role = 'teacher' where email = 'teacher@example.com';
