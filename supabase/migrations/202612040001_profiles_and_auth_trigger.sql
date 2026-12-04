-- Migration 001: Public user profiles linked to auth.users, safe citizen-default trigger,
-- privilege-escalation guards, and last-administrator safeguard.
-- Safe and idempotent to re-run. Does NOT alter app_state or issue-photos.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null,
  avatar_url text,
  role text not null default 'citizen'
    check (role in ('citizen', 'verifier', 'official', 'admin')),
  department text,
  designation text,
  ward text,
  sector_id text not null default 'S04',
  initials text not null default 'CT',
  avatar_color text not null default '#007AFF',
  account_status text not null default 'active'
    check (account_status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles (role);
create index if not exists idx_profiles_status on public.profiles (account_status);
create index if not exists idx_profiles_department on public.profiles (department);
create unique index if not exists idx_profiles_email_lower on public.profiles (lower(email));

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.compute_profile_initials(p_name text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_cleaned text;
  v_parts text[];
begin
  v_cleaned := regexp_replace(coalesce(trim(p_name), ''), '^(engr|dr|mr|mrs|ms)\.?\s+', '', 'i');
  v_parts := regexp_split_to_array(trim(v_cleaned), '\s+');
  if array_length(v_parts, 1) is null or v_parts[1] = '' then
    return 'CT';
  end if;
  if array_length(v_parts, 1) = 1 then
    return upper(substr(v_parts[1], 1, 2));
  end if;
  return upper(substr(v_parts[1], 1, 1) || substr(v_parts[array_length(v_parts, 1)], 1, 1));
end;
$$;

-- Every new Supabase Auth signup ALWAYS initializes with role = 'citizen' and account_status = 'active',
-- completely ignoring any role/department/status metadata supplied by the client.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_sector text;
  v_ward text;
begin
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'CityTrace User'
  );
  v_sector := coalesce(nullif(trim(new.raw_user_meta_data ->> 'sector_id'), ''), 'S04');
  v_ward := nullif(trim(new.raw_user_meta_data ->> 'ward'), '');

  insert into public.profiles (
    id,
    full_name,
    email,
    role,
    department,
    ward,
    sector_id,
    initials,
    account_status
  )
  values (
    new.id,
    left(v_name, 80),
    lower(coalesce(new.email, '')),
    'citizen',
    null,
    left(v_ward, 60),
    left(v_sector, 16),
    public.compute_profile_initials(v_name),
    'active'
  )
  on conflict (id) do update
    set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Block client/authenticated sessions from mutating security-sensitive profile columns directly.
create or replace function public.protect_profile_security_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_privileged boolean;
begin
  v_is_privileged :=
    current_setting('app.bypass_profile_guard', true) = 'on'
    or coalesce(auth.role(), '') = 'service_role'
    or current_user in ('postgres', 'supabase_admin');

  if not v_is_privileged then
    if new.id is distinct from old.id
       or new.email is distinct from old.email
       or new.role is distinct from old.role
       or new.department is distinct from old.department
       or new.account_status is distinct from old.account_status then
      raise exception 'Forbidden: security-sensitive profile fields can only be modified by an administrator.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_security_fields on public.profiles;
create trigger trg_protect_profile_security_fields
  before update on public.profiles
  for each row execute function public.protect_profile_security_fields();

-- Prevent accidental removal, suspension, or demotion of the last active administrator.
create or replace function public.prevent_last_admin_removal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining integer;
begin
  if old.role = 'admin' and old.account_status = 'active' then
    if tg_op = 'DELETE'
       or new.role <> 'admin'
       or new.account_status <> 'active' then
      select count(*)
        into v_remaining
        from public.profiles
       where role = 'admin'
         and account_status = 'active'
         and id <> old.id;

      if v_remaining = 0 then
        raise exception 'Cannot remove, suspend, or demote the last active administrator.'
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_last_admin_removal on public.profiles;
create trigger trg_prevent_last_admin_removal
  before update or delete on public.profiles
  for each row execute function public.prevent_last_admin_removal();

alter table public.profiles enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = id and account_status = 'active')
  with check (auth.uid() = id and account_status = 'active');

-- Backfill profiles safely for any pre-existing auth.users rows (as citizen by default).
insert into public.profiles (
  id,
  full_name,
  email,
  role,
  sector_id,
  initials,
  account_status
)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1), 'CityTrace User'),
  lower(coalesce(u.email, '')),
  'citizen',
  'S04',
  public.compute_profile_initials(coalesce(u.raw_user_meta_data ->> 'full_name', u.email)),
  'active'
from auth.users u
where not exists (
  select 1 from public.profiles p where p.id = u.id
);
