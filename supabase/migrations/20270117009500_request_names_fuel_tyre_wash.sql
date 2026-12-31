-- Fuel, tyre and car wash requests had no name in the "waiting for you" box (it said just "request")
-- and no details line. They now have their own names (also used in emails) and a one-line summary:
-- vehicle, what is asked for and the date, with the driver or requester.

create or replace function public.workflow_request_label(p_table text)
returns text language sql immutable as $$
  select case p_table when 'leave_requests' then 'leave request' when 'vehicle_requests' then 'vehicle request' when 'outstation_requests' then 'outstation allowance'
    when 'petty_cash_requests' then 'petty cash request' when 'petty_cash_transactions' then 'petty cash transaction'
    when 'timesheets' then 'timesheet' when 'maintenance_invoices' then 'maintenance invoice'
    when 'fuel_requests' then 'fuel request' when 'tyre_requests' then 'tyre request' when 'wash_requests' then 'car wash request'
    else 'request' end;
$$;

-- Summary for the request kinds the approval emails do not cover.
create or replace function public.waiting_request_brief(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_reg text;
  v_who text;
  v_what text;
  v_date date;
  v_vehicle uuid;
  v_driver uuid;
  v_creator uuid;
begin
  if p_table = 'fuel_requests' then
    select f.vehicle_id, f.driver_id, f.created_by, f.request_date,
           coalesce(trim(to_char(f.fuel_required_l, 'FM999990.##')) || ' L', 'Fuel')
      into v_vehicle, v_driver, v_creator, v_date, v_what
    from public.fuel_requests f where f.id = p_id;
  elsif p_table = 'tyre_requests' then
    select r.vehicle_id, r.driver_id, r.created_by, r.request_date,
           r.quantity || case when r.quantity = 1 then ' tyre' else ' tyres' end || coalesce(' (' || nullif(trim(r.tyre_size), '') || ')', '')
      into v_vehicle, v_driver, v_creator, v_date, v_what
    from public.tyre_requests r where r.id = p_id;
  elsif p_table = 'wash_requests' then
    select w.vehicle_id, w.driver_id, w.created_by, w.request_date,
           coalesce(nullif(array_to_string(w.category_names, ', '), ''), 'Car wash')
      into v_vehicle, v_driver, v_creator, v_date, v_what
    from public.wash_requests w where w.id = p_id;
  else
    return null;
  end if;
  if v_date is null then
    return null;
  end if;
  select registration into v_reg from public.vehicles where id = v_vehicle;
  select coalesce((select full_name from public.drivers where id = v_driver), (select full_name from public.profiles where id = v_creator)) into v_who;
  return jsonb_build_object(
    'summary', concat_ws(', ', nullif(v_reg, ''), v_what, to_char(v_date, 'DD Mon YYYY')),
    'requester', coalesce(v_who, ''));
end;
$$;
revoke all on function public.waiting_request_brief(text, uuid) from public, anon, authenticated;

create or replace function public.my_waiting_requests_all()
returns table (record_id uuid, table_name text, step text, step_label text, kind text, request text, summary text, requester text, since timestamptz, path text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_company uuid := public.my_company_id();
  t record;
  x record;
  v_pending jsonb;
  v_summary jsonb;
  n integer := 0;
begin
  if v_me is null or v_company is null then
    return;
  end if;
  for t in
    select tr.table_name, tr.resource_key, r.path as base_path
    from public.table_resources tr
    left join public.resources r on r.key = tr.resource_key
    where tr.is_request
  loop
    for x in execute format(
      'select y.id, y.created_at from public.%I y
       where y.company_id = $1 and y.deleted_at is null and y.status::text in (''submitted'', ''approved'')
         and y.created_by is distinct from $2
       order by y.created_at desc limit 100', t.table_name)
      using v_company, v_me
    loop
      v_pending := public.my_pending_step(t.table_name, x.id);
      continue when v_pending is null;
      v_summary := coalesce(public.workflow_request_summary(t.table_name, x.id), public.waiting_request_brief(t.table_name, x.id));
      record_id := x.id;
      table_name := t.table_name;
      step := v_pending ->> 'step';
      step_label := v_pending ->> 'label';
      kind := v_pending ->> 'kind';
      request := public.workflow_request_label(t.table_name);
      summary := v_summary ->> 'summary';
      requester := v_summary ->> 'requester';
      since := x.created_at;
      path := coalesce(v_summary ->> 'path', t.base_path || '/' || x.id);
      return next;
      n := n + 1;
      exit when n >= 50;
    end loop;
    exit when n >= 50;
  end loop;
end;
$$;
revoke all on function public.my_waiting_requests_all() from public, anon;
grant execute on function public.my_waiting_requests_all() to authenticated;
