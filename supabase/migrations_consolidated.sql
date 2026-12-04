-- =============================================================================
-- CITYTRACE — Consolidated Non-Destructive Production SQL Migration
-- Run in Supabase Dashboard -> SQL Editor (idempotent & preserves app_state).
-- =============================================================================

-- 0. Existing runtime state & issue-photos bucket (ensured without touching existing data)
create table if not exists public.app_state (
  key        text primary key,
  data       jsonb not null default '{}'::jsonb,
  version    integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.app_state enable row level security;
insert into public.app_state (key) values ('issues'), ('governance')
on conflict (key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('issue-photos', 'issue-photos', true, 2000000,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 1. Profiles & auth signup trigger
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
returns trigger language plpgsql security definer set search_path = public as $$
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
returns text language plpgsql immutable set search_path = public as $$
declare
  v_cleaned text;
  v_parts text[];
begin
  v_cleaned := regexp_replace(coalesce(trim(p_name), ''), '^(engr|dr|mr|mrs|ms)\.?\s+', '', 'i');
  v_parts := regexp_split_to_array(trim(v_cleaned), '\s+');
  if array_length(v_parts, 1) is null or v_parts[1] = '' then return 'CT'; end if;
  if array_length(v_parts, 1) = 1 then return upper(substr(v_parts[1], 1, 2)); end if;
  return upper(substr(v_parts[1], 1, 1) || substr(v_parts[array_length(v_parts, 1)], 1, 1));
end;
$$;

create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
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
    id, full_name, email, role, department, ward, sector_id, initials, account_status
  ) values (
    new.id, left(v_name, 80), lower(coalesce(new.email, '')), 'citizen', null,
    left(v_ward, 60), left(v_sector, 16), public.compute_profile_initials(v_name), 'active'
  )
  on conflict (id) do update set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.protect_profile_security_fields()
returns trigger language plpgsql security definer set search_path = public as $$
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

create or replace function public.prevent_last_admin_removal()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_remaining integer;
begin
  if old.role = 'admin' and old.account_status = 'active' then
    if tg_op = 'DELETE' or new.role <> 'admin' or new.account_status <> 'active' then
      select count(*) into v_remaining
        from public.profiles
       where role = 'admin' and account_status = 'active' and id <> old.id;
      if v_remaining = 0 then
        raise exception 'Cannot remove, suspend, or demote the last active administrator.'
          using errcode = 'P0001';
      end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_last_admin_removal on public.profiles;
create trigger trg_prevent_last_admin_removal
  before update or delete on public.profiles
  for each row execute function public.prevent_last_admin_removal();

alter table public.profiles enable row level security;
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select to authenticated using (auth.uid() = id);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (auth.uid() = id and account_status = 'active')
  with check (auth.uid() = id and account_status = 'active');

insert into public.profiles (id, full_name, email, role, sector_id, initials, account_status)
select u.id,
  coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(u.email, ''), '@', 1), 'CityTrace User'),
  lower(coalesce(u.email, '')), 'citizen', 'S04',
  public.compute_profile_initials(coalesce(u.raw_user_meta_data ->> 'full_name', u.email)), 'active'
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id);

-- 2. Role Requests & Private Role Document Storage
create table if not exists public.role_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  requested_role text not null check (requested_role in ('verifier', 'official')),
  requested_department text,
  designation text,
  justification text not null check (char_length(trim(justification)) >= 15),
  supporting_info text,
  supporting_doc_path text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  decision_notes text,
  constraint role_requests_official_needs_dept check (
    requested_role <> 'official'
    or (requested_department is not null and char_length(trim(requested_department)) > 0)
  )
);

create unique index if not exists idx_role_requests_one_pending_per_user
  on public.role_requests (user_id) where status = 'pending';
create index if not exists idx_role_requests_status_created
  on public.role_requests (status, created_at desc);
create index if not exists idx_role_requests_user_created
  on public.role_requests (user_id, created_at desc);

alter table public.role_requests enable row level security;
drop policy if exists role_requests_select_own on public.role_requests;
create policy role_requests_select_own on public.role_requests for select to authenticated using (auth.uid() = user_id);
drop policy if exists role_requests_insert_own on public.role_requests;
create policy role_requests_insert_own on public.role_requests for insert to authenticated
  with check (auth.uid() = user_id and status = 'pending' and reviewed_at is null and reviewed_by is null and decision_notes is null);
drop policy if exists role_requests_withdraw_own on public.role_requests;
create policy role_requests_withdraw_own on public.role_requests for update to authenticated
  using (auth.uid() = user_id and status = 'pending')
  with check (auth.uid() = user_id and status = 'withdrawn' and reviewed_at is null and reviewed_by is null);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('role-documents', 'role-documents', false, 5242880,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 3. Immutable Admin Audit Logs
create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete restrict,
  action text not null,
  target_type text not null,
  target_id text not null,
  previous_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_logs_created on public.admin_audit_logs (created_at desc);
create index if not exists idx_admin_audit_logs_admin_created on public.admin_audit_logs (admin_id, created_at desc);
create index if not exists idx_admin_audit_logs_target on public.admin_audit_logs (target_type, target_id);

create or replace function public.prevent_audit_log_mutation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  raise exception 'admin_audit_logs is append-only; updates and deletes are prohibited.'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_admin_audit_logs_immutable on public.admin_audit_logs;
create trigger trg_admin_audit_logs_immutable
  before update or delete on public.admin_audit_logs
  for each row execute function public.prevent_audit_log_mutation();

alter table public.admin_audit_logs enable row level security;

-- 4. Transactional Admin RPCs
create or replace function public.review_role_request(
  p_request_id uuid, p_admin_id uuid, p_decision text,
  p_assigned_department text default null, p_decision_notes text default ''
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin public.profiles%rowtype;
  v_req public.role_requests%rowtype;
  v_applicant public.profiles%rowtype;
  v_target_dept text;
  v_notes text;
  v_prev jsonb;
  v_next jsonb;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.' using errcode = '22023';
  end if;
  v_notes := trim(coalesce(p_decision_notes, ''));
  if char_length(v_notes) < 5 then
    raise exception 'Decision notes must be at least 5 characters.' using errcode = '22023';
  end if;

  select * into v_admin from public.profiles
   where id = p_admin_id and role = 'admin' and account_status = 'active';
  if not found then
    raise exception 'Active administrator privileges required.' using errcode = '42501';
  end if;

  select * into v_req from public.role_requests where id = p_request_id for update;
  if not found then raise exception 'Role request not found.' using errcode = 'P0002'; end if;
  if v_req.status <> 'pending' then
    raise exception 'Role request has already been processed (status: %).', v_req.status using errcode = 'P0001';
  end if;

  select * into v_applicant from public.profiles where id = v_req.user_id for update;
  if not found then raise exception 'Applicant profile not found.' using errcode = 'P0002'; end if;

  v_target_dept := null;
  if p_decision = 'approved' and v_req.requested_role = 'official' then
    v_target_dept := coalesce(nullif(trim(p_assigned_department), ''), nullif(trim(v_req.requested_department), ''));
    if v_target_dept is null then
      raise exception 'A municipal department is required when approving a Government Official.' using errcode = '22023';
    end if;
  end if;

  update public.role_requests
     set status = p_decision, reviewed_at = now(), reviewed_by = p_admin_id,
         decision_notes = v_notes, requested_department = coalesce(v_target_dept, requested_department)
   where id = p_request_id;

  v_prev := jsonb_build_object('request_status', v_req.status, 'role', v_applicant.role, 'department', v_applicant.department);

  if p_decision = 'approved' then
    perform set_config('app.bypass_profile_guard', 'on', true);
    update public.profiles
       set role = v_req.requested_role,
           department = v_target_dept,
           designation = coalesce(nullif(trim(v_req.designation), ''), designation)
     where id = v_applicant.id;
  end if;

  v_next := jsonb_build_object(
    'request_status', p_decision,
    'role', case when p_decision = 'approved' then v_req.requested_role else v_applicant.role end,
    'department', case when p_decision = 'approved' then v_target_dept else v_applicant.department end
  );

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, previous_values, new_values, reason)
  values (p_admin_id, case when p_decision = 'approved' then 'role_request_approved' else 'role_request_rejected' end,
          'role_request', p_request_id::text, v_prev, v_next, v_notes);

  return jsonb_build_object(
    'request_id', p_request_id, 'user_id', v_applicant.id, 'decision', p_decision,
    'role', case when p_decision = 'approved' then v_req.requested_role else v_applicant.role end,
    'department', case when p_decision = 'approved' then v_target_dept else v_applicant.department end
  );
end;
$$;

create or replace function public.admin_update_user_profile(
  p_target_user_id uuid, p_admin_id uuid, p_role text default null,
  p_department text default null, p_account_status text default null, p_reason text default ''
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_admin public.profiles%rowtype;
  v_target public.profiles%rowtype;
  v_next_role text;
  v_next_dept text;
  v_next_status text;
  v_clean_reason text;
  v_remaining_admins integer;
  v_action text;
begin
  v_clean_reason := trim(coalesce(p_reason, ''));
  if char_length(v_clean_reason) < 5 then
    raise exception 'Administrative reason must be at least 5 characters.' using errcode = '22023';
  end if;

  select * into v_admin from public.profiles
   where id = p_admin_id and role = 'admin' and account_status = 'active';
  if not found then
    raise exception 'Active administrator privileges required.' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_target_user_id for update;
  if not found then raise exception 'Target user profile not found.' using errcode = 'P0002'; end if;

  v_next_role := coalesce(nullif(trim(p_role), ''), v_target.role);
  v_next_status := coalesce(nullif(trim(p_account_status), ''), v_target.account_status);
  if v_next_role not in ('citizen', 'verifier', 'official', 'admin') then
    raise exception 'Invalid role specified.' using errcode = '22023';
  end if;
  if v_next_status not in ('active', 'suspended') then
    raise exception 'Invalid account_status specified.' using errcode = '22023';
  end if;
  if v_next_role = 'admin' and v_target.role <> 'admin' then
    raise exception 'Administrator provisioning requires the operator bootstrap procedure.' using errcode = '42501';
  end if;

  if v_next_role = 'official' then
    v_next_dept := coalesce(nullif(trim(p_department), ''), v_target.department);
    if v_next_dept is null then
      raise exception 'Government Officials must be assigned an authorized department.' using errcode = '22023';
    end if;
  else
    v_next_dept := null;
  end if;

  if v_target.role = 'admin' and v_target.account_status = 'active'
     and (v_next_role <> 'admin' or v_next_status <> 'active') then
    select count(*) into v_remaining_admins from public.profiles
     where role = 'admin' and account_status = 'active' and id <> v_target.id;
    if v_remaining_admins = 0 then
      raise exception 'Cannot demote or suspend the last active administrator.' using errcode = 'P0001';
    end if;
  end if;

  if v_target.role = v_next_role and v_target.department is not distinct from v_next_dept and v_target.account_status = v_next_status then
    raise exception 'No changes requested for this user profile.' using errcode = '22023';
  end if;

  perform set_config('app.bypass_profile_guard', 'on', true);
  update public.profiles set role = v_next_role, department = v_next_dept, account_status = v_next_status where id = v_target.id;

  v_action := case
    when v_target.account_status <> v_next_status and v_next_status = 'suspended' then 'user_suspended'
    when v_target.account_status <> v_next_status and v_next_status = 'active' then 'user_reactivated'
    else 'user_role_updated'
  end;

  insert into public.admin_audit_logs (admin_id, action, target_type, target_id, previous_values, new_values, reason)
  values (p_admin_id, v_action, 'profile', v_target.id::text,
          jsonb_build_object('role', v_target.role, 'department', v_target.department, 'account_status', v_target.account_status),
          jsonb_build_object('role', v_next_role, 'department', v_next_dept, 'account_status', v_next_status),
          v_clean_reason);

  return jsonb_build_object('id', v_target.id, 'role', v_next_role, 'department', v_next_dept, 'account_status', v_next_status);
end;
$$;

revoke all on function public.review_role_request(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.review_role_request(uuid, uuid, text, text, text) to service_role;

revoke all on function public.admin_update_user_profile(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_update_user_profile(uuid, uuid, text, text, text, text) to service_role;

notify pgrst, 'reload schema';
