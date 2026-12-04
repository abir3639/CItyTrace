-- Migration 002: Elevated role application workflow and private supporting-document storage.
-- Citizens apply for 'verifier' or 'official'; only administrators can approve/reject.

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

-- At most one active pending application per user.
create unique index if not exists idx_role_requests_one_pending_per_user
  on public.role_requests (user_id)
  where status = 'pending';

create index if not exists idx_role_requests_status_created
  on public.role_requests (status, created_at desc);

create index if not exists idx_role_requests_user_created
  on public.role_requests (user_id, created_at desc);

alter table public.role_requests enable row level security;

drop policy if exists role_requests_select_own on public.role_requests;
create policy role_requests_select_own
  on public.role_requests
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists role_requests_insert_own on public.role_requests;
create policy role_requests_insert_own
  on public.role_requests
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and status = 'pending'
    and reviewed_at is null
    and reviewed_by is null
    and decision_notes is null
  );

drop policy if exists role_requests_withdraw_own on public.role_requests;
create policy role_requests_withdraw_own
  on public.role_requests
  for update
  to authenticated
  using (auth.uid() = user_id and status = 'pending')
  with check (
    auth.uid() = user_id
    and status = 'withdrawn'
    and reviewed_at is null
    and reviewed_by is null
  );

-- Private storage bucket for role verification supporting documents (never public URLs).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'role-documents',
  'role-documents',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
