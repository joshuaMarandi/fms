-- Who takes the next action on a request, by position (role), not by name: shown to the requester
-- on the approval panel ("Next action: Fleet manager"). Admin or owner roles are named only when
-- nobody else may act on the step.

create or replace function public.next_action_positions(p_table text, p_id uuid)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.my_company_id();
  v_resource_key text;
  v_row jsonb;
  v_step text;
  v_resource text;
  v_requester uuid;
  v_out text[];
begin
  if auth.uid() is null or v_company is null then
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
    return array['Requester'];
  end if;
  -- Manual plan with nobody holding the prepare permission: the trip approvers prepare it.
  if v_step = 'prepare' and not exists (select 1 from public.workflow_approvers(v_company, v_resource, v_requester)) then
    v_resource := 'daily_use.trip_requests';
  end if;

  with who as (
    select a.user_id, a.rank,
           exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id
                   where ur.user_id = a.user_id and (r.is_admin or r.is_owner)) as is_admin
    from public.workflow_approvers(v_company, v_resource, v_requester) a
  ), pick as (
    select w.* from who w
    where not w.is_admin or not exists (select 1 from who x where not x.is_admin)
  ), labels as (
    select public.person_role_label(p.user_id) as label, min(p.rank) as rank
    from pick p group by 1
  )
  select array_agg(l.label order by l.rank) into v_out from labels l where l.label is not null;
  return v_out;
end;
$$;
revoke all on function public.next_action_positions(text, uuid) from public, anon;
grant execute on function public.next_action_positions(text, uuid) to authenticated;
