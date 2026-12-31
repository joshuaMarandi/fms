-- Stages that really follow each other, and one answer to "where is this request and who acts next".
--
-- 1. A later stage (HR review, HOD approval or verification, HSE sign-off of the journey plan) is
--    decided only by roles that hold "approve" on that stage itself. Before, approve on a parent
--    (for example on all of Expenses) also counted, so the fleet manager could approve the HOD stage
--    and was still listed as "Next action by" after approving the first stage. When nobody in the
--    company holds the stage, the old rule stays, so a request is never stuck.
-- 2. The owner may still do anything, but is never listed as the person a request waits on and is
--    not emailed for every company's requests.
-- 3. request_next_action gives the stage, its label, the positions that act on it and whether the
--    signed-in person may decide it, from the same rules the decision uses.

-- Stage keys that need their own grant.
create or replace function public.strict_step_resource(p_resource text)
returns boolean language sql immutable as $$
  select p_resource in (
    'expenses.leave.requests.hr',
    'expenses.leave.requests.hod',
    'expenses.admin.outstation.hod',
    'expenses.admin.petty_cash.hod',
    'expenses.timesheet.hod',
    'expenses.maintenance.costs.hod',
    'daily_use.trip_requests.jmp_hse');
$$;

-- Someone active in the company (not the owner) holds approve on the stage itself.
create or replace function public.step_holders_exist(p_company uuid, p_resource text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.profiles p
    join public.user_roles ur on ur.user_id = p.id
    join public.roles r on r.id = ur.role_id
    join public.role_grants g on g.role_id = ur.role_id
    where p.company_id = p_company and p.is_active and not r.is_owner
      and g.resource_key = p_resource and 'approve' = any(g.actions));
$$;
revoke all on function public.step_holders_exist(uuid, text) from public, anon;
grant execute on function public.step_holders_exist(uuid, text) to authenticated, service_role;

create or replace function public.permission_scope_for(p_user uuid, p_resource text, p_action public.permission_action)
returns public.grant_scope language plpgsql stable security definer set search_path = public as $$
declare
  v_scope public.grant_scope;
  v_company uuid;
  v_strict boolean := false;
begin
  if p_user is null then
    return null;
  end if;

  if public.maintenance_on() and not public.is_developer_user(p_user) then
    return null;
  end if;

  if exists (
    select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
    where ur.user_id = p_user and r.is_owner
  ) then
    return 'all'::public.grant_scope;
  end if;

  select company_id into v_company from public.profiles where id = p_user and is_active;
  if v_company is null or not public.company_access_ok(v_company) or not public.package_allows(v_company, p_resource) then
    return null;
  end if;

  -- A later stage: only its own grant counts, when the company has someone holding it.
  if p_action = 'approve' and public.strict_step_resource(p_resource) then
    v_strict := public.step_holders_exist(v_company, p_resource);
  end if;

  with best as (
    select distinct on (ur.role_id)
      ur.role_id, g.actions, g.scope
    from public.user_roles ur
    join public.role_grants g on g.role_id = ur.role_id
    where ur.user_id = p_user
      and (g.resource_key = p_resource or (not v_strict and starts_with(p_resource, g.resource_key || '.')))
    order by ur.role_id, length(g.resource_key) desc
  )
  select max(scope) into v_scope
  from best
  where p_action = any(actions);

  return v_scope;
end;
$$;

-- The people who act on a stage: never the requester, never the owner.
create or replace function public.workflow_approvers(p_company uuid, p_resource text, p_requester uuid)
returns table (user_id uuid, full_name text, email text, phone text, wants_email boolean, rank bigint)
language sql stable security definer set search_path = public as $$
  with req as (select department from public.profiles where id = p_requester),
  cand as (
    select pr.id, pr.full_name, pr.email, pr.phone, pr.department, pr.notification_prefs,
           public.permission_scope_for(pr.id, p_resource, 'approve') as scope,
           exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                   where ur.user_id = pr.id and (r.is_admin or r.is_owner)) as is_admin
    from public.profiles pr
    where pr.company_id = p_company and pr.is_active and pr.id is distinct from p_requester
      and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                      where ur.user_id = pr.id and r.is_owner)
  )
  select c.id, c.full_name, nullif(trim(coalesce(c.email, '')), ''), c.phone,
         coalesce((c.notification_prefs ->> 'email')::boolean, true),
         row_number() over (
           order by (c.scope = 'department' and c.department is not null and c.department = (select department from req)) desc,
                    c.is_admin asc, c.full_name, c.id)
  from cand c
  where c.scope in ('all', 'department');
$$;

-- Where the request is now and who acts next. Null when nothing is waiting.
-- {step, label, positions: [role names], can_decide}
create or replace function public.request_next_action(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_resource_key text;
  v_row jsonb;
  v_step text;
  v_resource text;
  v_requester uuid;
  v_strict boolean;
  v_scope public.grant_scope;
  v_can boolean := false;
  v_positions text[];
begin
  if v_me is null or v_company is null then
    return null;
  end if;
  select tr.resource_key into v_resource_key from public.table_resources tr where tr.table_name = p_table and tr.is_request;
  if v_resource_key is null then
    return null;
  end if;
  execute format('select to_jsonb(x.*) from public.%I x where x.id = $1 and x.company_id = $2 and x.deleted_at is null', p_table)
    into v_row using p_id, v_company;
  if v_row is null then
    return null;
  end if;
  v_requester := (v_row ->> 'created_by')::uuid;

  if public.is_staged(p_table) or p_table = 'vehicle_requests' then
    select o_step, o_resource into v_step, v_resource from public.workflow_current_step(p_table, p_id);
  elsif v_row ->> 'status' = 'submitted' then
    v_step := 'approval';
    v_resource := v_resource_key;
  end if;
  if v_step is null or v_resource is null then
    return null;
  end if;

  if v_step = 'requester' then
    return jsonb_build_object(
      'step', v_step,
      'label', public.workflow_step_label_for(p_table, v_step),
      'positions', jsonb_build_array('Requester'),
      'can_decide', v_me in (v_requester, nullif(v_row ->> 'requester_id', '')::uuid));
  end if;

  -- Manual plan with nobody holding the prepare permission: the trip approvers prepare it.
  if v_step = 'prepare' and not exists (select 1 from public.workflow_approvers(v_company, v_resource, v_requester)) then
    v_resource := 'daily_use.trip_requests';
  end if;

  -- May the signed-in person decide this stage (the same rule the decision checks)?
  if public.is_staged(p_table) then
    v_scope := public.permission_scope_for(v_me, v_resource, 'approve');
    v_can := v_scope is not null and (v_scope <> 'own' or v_requester = v_me);
  else
    v_can := public.row_access(v_resource, 'approve', v_company, v_requester, nullif(v_row ->> 'driver_id', '')::uuid);
  end if;

  -- The positions: the role that gives each approver this stage (not just their main role).
  v_strict := public.strict_step_resource(v_resource) and public.step_holders_exist(v_company, v_resource);
  with who as (
    select a.user_id, a.rank from public.workflow_approvers(v_company, v_resource, v_requester) a
  ), via as (
    select w.user_id, w.rank, r.name, r.is_admin
    from who w
    join public.user_roles ur on ur.user_id = w.user_id
    join public.roles r on r.id = ur.role_id and not r.is_owner
    join public.role_grants g on g.role_id = r.id
    where 'approve' = any(g.actions)
      and (g.resource_key = v_resource or (not v_strict and starts_with(v_resource, g.resource_key || '.')))
      -- The role's closest grant is the one that counts.
      and not exists (
        select 1 from public.role_grants g2
        where g2.role_id = r.id and length(g2.resource_key) > length(g.resource_key)
          and (g2.resource_key = v_resource or starts_with(v_resource, g2.resource_key || '.')))
  ), pick as (
    select v.* from via v
    where not v.is_admin or not exists (select 1 from via x where not x.is_admin)
  )
  select array_agg(x.name order by x.rank) into v_positions
  from (select p.name, min(p.rank) as rank from pick p group by p.name) x;

  return jsonb_build_object(
    'step', v_step,
    'label', public.workflow_step_label_for(p_table, v_step),
    'positions', coalesce(to_jsonb(v_positions), '[]'::jsonb),
    'can_decide', coalesce(v_can, false));
end;
$$;
revoke all on function public.request_next_action(text, uuid) from public, anon;
grant execute on function public.request_next_action(text, uuid) to authenticated;

-- Kept for anything still calling it: the positions from request_next_action.
create or replace function public.next_action_positions(p_table text, p_id uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select nullif(array(select jsonb_array_elements_text(public.request_next_action(p_table, p_id) -> 'positions')), '{}');
$$;
revoke all on function public.next_action_positions(text, uuid) from public, anon;
grant execute on function public.next_action_positions(text, uuid) to authenticated;
