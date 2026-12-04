-- Migration 003: Append-only Administrative Audit Logs.
-- Records role assignments, approvals, rejections, suspensions, reactivations, and moderations.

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

create index if not exists idx_admin_audit_logs_created
  on public.admin_audit_logs (created_at desc);

create index if not exists idx_admin_audit_logs_admin_created
  on public.admin_audit_logs (admin_id, created_at desc);

create index if not exists idx_admin_audit_logs_target
  on public.admin_audit_logs (target_type, target_id);

-- Enforce strict immutability: audit entries cannot be edited or deleted.
create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'admin_audit_logs is append-only; updates and deletes are prohibited.'
    using errcode = '42501';
end;
$$;

drop trigger if exists trg_admin_audit_logs_immutable on public.admin_audit_logs;
create trigger trg_admin_audit_logs_immutable
  before update or delete on public.admin_audit_logs
  for each row execute function public.prevent_audit_log_mutation();

-- No client RLS policies: readable/writable only through server-side service role operations.
alter table public.admin_audit_logs enable row level security;
