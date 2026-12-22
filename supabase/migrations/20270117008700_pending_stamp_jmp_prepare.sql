-- The authoriser's stamp on a long trip with a manual journey management plan: the first step,
-- "Prepare and upload the journey management plan", is done by the fleet manager (or whoever holds the
-- prepare permission), not by the requester, so it shows them the stamp too.

create or replace function public.my_pending_step(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_resource_key text;
  v_row jsonb;
  v_step text;
  v_resource text;
  v_label text;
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

  if public.is_staged(p_table) or p_table = 'vehicle_requests' then
    -- A trip request also waits on the HSE manager after it is approved (journey management plan).
    select o_step, o_resource into v_step, v_resource from public.workflow_current_step(p_table, p_id);
  elsif v_row ->> 'status' = 'submitted' then
    v_step := 'approval';
    v_resource := v_resource_key;
  end if;
  -- The requester signing their own plan keeps the requester's view.
  if v_step is null or v_resource is null or v_step = 'requester' then
    return null;
  end if;
  if (v_row ->> 'created_by')::uuid = v_me then
    return null;
  end if;
  -- Manual plan: whoever may prepare and upload it; when nobody holds that, the trip approvers
  -- (the same rule as the email that asks for it).
  if v_step = 'prepare' then
    if not public.row_access(v_resource, 'approve', v_company, (v_row ->> 'created_by')::uuid, nullif(v_row ->> 'driver_id', '')::uuid)
       and (exists (select 1 from public.workflow_approvers(v_company, v_resource, (v_row ->> 'created_by')::uuid))
            or not public.row_access('daily_use.trip_requests', 'approve', v_company, (v_row ->> 'created_by')::uuid, nullif(v_row ->> 'driver_id', '')::uuid)) then
      return null;
    end if;
  elsif not public.row_access(v_resource, 'approve', v_company, (v_row ->> 'created_by')::uuid, nullif(v_row ->> 'driver_id', '')::uuid) then
    return null;
  end if;
  v_label := public.workflow_step_label_for(p_table, v_step);
  return jsonb_build_object(
    'step', v_step,
    'label', v_label,
    'kind', case when p_table = 'petty_cash_transactions' or v_label ~* 'verif' then 'verify' else 'approve' end);
end;
$$;
revoke all on function public.my_pending_step(text, uuid) from public, anon;
grant execute on function public.my_pending_step(text, uuid) to authenticated;
