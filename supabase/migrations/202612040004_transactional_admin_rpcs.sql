-- Migration 004: Transactional, least-privilege administrative RPCs.
-- Executed exclusively by server-side service_role routes after verifying active admin + MFA.

create or replace function public.review_role_request(
  p_request_id uuid,
  p_admin_id uuid,
  p_decision text,
  p_assigned_department text default null,
  p_decision_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  select * into v_admin
    from public.profiles
   where id = p_admin_id
     and role = 'admin'
     and account_status = 'active';
  if not found then
    raise exception 'Active administrator privileges required.' using errcode = '42501';
  end if;

  select * into v_req
    from public.role_requests
   where id = p_request_id
   for update;
  if not found then
    raise exception 'Role request not found.' using errcode = 'P0002';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'Role request has already been processed (status: %).', v_req.status
      using errcode = 'P0001';
  end if;

  select * into v_applicant
    from public.profiles
   where id = v_req.user_id
   for update;
  if not found then
    raise exception 'Applicant profile not found.' using errcode = 'P0002';
  end if;

  v_target_dept := null;
  if p_decision = 'approved' and v_req.requested_role = 'official' then
    v_target_dept := coalesce(
      nullif(trim(p_assigned_department), ''),
      nullif(trim(v_req.requested_department), '')
    );
    if v_target_dept is null then
      raise exception 'A municipal department is required when approving a Government Official.'
        using errcode = '22023';
    end if;
  end if;

  update public.role_requests
     set status = p_decision,
         reviewed_at = now(),
         reviewed_by = p_admin_id,
         decision_notes = v_notes,
         requested_department = coalesce(v_target_dept, requested_department)
   where id = p_request_id;

  v_prev := jsonb_build_object(
    'request_status', v_req.status,
    'role', v_applicant.role,
    'department', v_applicant.department
  );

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

  insert into public.admin_audit_logs (
    admin_id,
    action,
    target_type,
    target_id,
    previous_values,
    new_values,
    reason
  )
  values (
    p_admin_id,
    case when p_decision = 'approved' then 'role_request_approved' else 'role_request_rejected' end,
    'role_request',
    p_request_id::text,
    v_prev,
    v_next,
    v_notes
  );

  return jsonb_build_object(
    'request_id', p_request_id,
    'user_id', v_applicant.id,
    'decision', p_decision,
    'role', case when p_decision = 'approved' then v_req.requested_role else v_applicant.role end,
    'department', case when p_decision = 'approved' then v_target_dept else v_applicant.department end
  );
end;
$$;

create or replace function public.admin_update_user_profile(
  p_target_user_id uuid,
  p_admin_id uuid,
  p_role text default null,
  p_department text default null,
  p_account_status text default null,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  select * into v_admin
    from public.profiles
   where id = p_admin_id
     and role = 'admin'
     and account_status = 'active';
  if not found then
    raise exception 'Active administrator privileges required.' using errcode = '42501';
  end if;

  select * into v_target
    from public.profiles
   where id = p_target_user_id
   for update;
  if not found then
    raise exception 'Target user profile not found.' using errcode = 'P0002';
  end if;

  v_next_role := coalesce(nullif(trim(p_role), ''), v_target.role);
  v_next_status := coalesce(nullif(trim(p_account_status), ''), v_target.account_status);

  if v_next_role not in ('citizen', 'verifier', 'official', 'admin') then
    raise exception 'Invalid role specified.' using errcode = '22023';
  end if;
  if v_next_status not in ('active', 'suspended') then
    raise exception 'Invalid account_status specified.' using errcode = '22023';
  end if;

  -- Ordinary dashboard operations cannot promote accounts to administrator.
  if v_next_role = 'admin' and v_target.role <> 'admin' then
    raise exception 'Administrator provisioning requires the operator bootstrap procedure.'
      using errcode = '42501';
  end if;

  if v_next_role = 'official' then
    v_next_dept := coalesce(nullif(trim(p_department), ''), v_target.department);
    if v_next_dept is null then
      raise exception 'Government Officials must be assigned an authorized department.'
        using errcode = '22023';
    end if;
  else
    v_next_dept := null;
  end if;

  -- Last administrator safeguard
  if v_target.role = 'admin' and v_target.account_status = 'active'
     and (v_next_role <> 'admin' or v_next_status <> 'active') then
    select count(*) into v_remaining_admins
      from public.profiles
     where role = 'admin'
       and account_status = 'active'
       and id <> v_target.id;
    if v_remaining_admins = 0 then
      raise exception 'Cannot demote or suspend the last active administrator.'
        using errcode = 'P0001';
    end if;
  end if;

  if v_target.role = v_next_role
     and v_target.department is not distinct from v_next_dept
     and v_target.account_status = v_next_status then
    raise exception 'No changes requested for this user profile.' using errcode = '22023';
  end if;

  perform set_config('app.bypass_profile_guard', 'on', true);
  update public.profiles
     set role = v_next_role,
         department = v_next_dept,
         account_status = v_next_status
   where id = v_target.id;

  v_action := case
    when v_target.account_status <> v_next_status and v_next_status = 'suspended' then 'user_suspended'
    when v_target.account_status <> v_next_status and v_next_status = 'active' then 'user_reactivated'
    else 'user_role_updated'
  end;

  insert into public.admin_audit_logs (
    admin_id,
    action,
    target_type,
    target_id,
    previous_values,
    new_values,
    reason
  )
  values (
    p_admin_id,
    v_action,
    'profile',
    v_target.id::text,
    jsonb_build_object(
      'role', v_target.role,
      'department', v_target.department,
      'account_status', v_target.account_status
    ),
    jsonb_build_object(
      'role', v_next_role,
      'department', v_next_dept,
      'account_status', v_next_status
    ),
    v_clean_reason
  );

  return jsonb_build_object(
    'id', v_target.id,
    'role', v_next_role,
    'department', v_next_dept,
    'account_status', v_next_status
  );
end;
$$;

revoke all on function public.review_role_request(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.review_role_request(uuid, uuid, text, text, text) to service_role;

revoke all on function public.admin_update_user_profile(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_update_user_profile(uuid, uuid, text, text, text, text) to service_role;

notify pgrst, 'reload schema';
