-- After the HOD's final approval (leave, outstation allowance, petty cash request, timesheet,
-- maintenance invoice), one email "for your information" goes to everyone responsible: the approvers
-- of every step, and everyone who may create or edit that kind of request for all records
-- (coordinators, HR, ...). Also the employee of a leave request or timesheet made for them. Not to
-- the person who raised it (they get "approved"), nor those already copied on that email (the first
-- step's approvers), nor the HOD who approved it.

create or replace function public.final_approval_inform()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_resource text := public.workflow_request_resource(tg_table_name);
  v_requester uuid := new.created_by;
  v_employee uuid := nullif(to_jsonb(new) ->> 'employee_id', '')::uuid;
  v_actor uuid := auth.uid();
  v_summary jsonb;
  v_company_name text;
  v_actor_name text;
  v_to text[];
begin
  if not (tg_op = 'UPDATE' and old.status = 'submitted' and new.status = 'approved') then
    return null;
  end if;
  v_summary := public.workflow_request_summary(tg_table_name, new.id);
  if v_summary is null then return null; end if;

  with people as (
    -- The approvers of every step
    select a.user_id from public.staged_steps(tg_table_name) s
    cross join lateral public.workflow_approvers(new.company_id, s.resource, v_requester) a
    union
    -- Everyone who may create or edit this kind of request for all records
    select pr.id from public.profiles pr
    where pr.company_id = new.company_id and pr.is_active
      and (public.permission_scope_for(pr.id, v_resource, 'edit') = 'all'
           or public.permission_scope_for(pr.id, v_resource, 'create') = 'all')
    union
    -- The employee it was made for
    select v_employee where v_employee is not null
  ), already as (
    -- Already told: copied on the requester's "approved" email
    select a.user_id from public.workflow_approvers(new.company_id, v_resource, v_requester) a
  )
  select array_agg(distinct lower(trim(pr.email))) into v_to
  from people x
  join public.profiles pr on pr.id = x.user_id
  where pr.company_id = new.company_id and pr.is_active
    and nullif(trim(coalesce(pr.email, '')), '') is not null
    and coalesce((pr.notification_prefs ->> 'email')::boolean, true)
    and pr.id is distinct from v_requester
    and pr.id is distinct from v_actor
    and pr.id not in (select user_id from already)
    and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                    where ur.user_id = pr.id and r.is_owner);
  if coalesce(cardinality(v_to), 0) = 0 then
    return null;
  end if;

  select name into v_company_name from public.companies where id = new.company_id;
  select full_name into v_actor_name from public.profiles where id = v_actor;
  insert into public.message_outbox (company_id, user_id, channel, recipient, template, data)
  values (new.company_id, null, 'email', v_to[1], 'request_final_info', jsonb_build_object(
    'record_table', tg_table_name,
    'record_id', new.id,
    'name', 'team',
    'company', coalesce(v_company_name, ''),
    'request', public.workflow_request_label(tg_table_name),
    'requester', v_summary ->> 'requester',
    'summary', v_summary ->> 'summary',
    'details', v_summary -> 'details',
    'approver', coalesce(nullif(v_actor_name, ''), 'the HOD'),
    'path', v_summary ->> 'path',
    'cc', to_jsonb(v_to[2:])));
  return null;
end;
$$;
revoke all on function public.final_approval_inform() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['leave_requests', 'outstation_requests', 'petty_cash_requests', 'timesheets', 'maintenance_invoices'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_final_inform', t);
    execute format('create trigger %I after update of status on public.%I for each row execute function public.final_approval_inform()', t || '_final_inform', t);
  end loop;
end $$;
