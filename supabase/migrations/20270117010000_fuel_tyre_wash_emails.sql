-- Fuel, tyre and car wash requests get the same emails and SMS as the other requests: when sent, the
-- approver gets the approval request (with the approve/reject link) and the others responsible a copy;
-- when approved or rejected, the requester is told. Their approvals and rejections are also kept as
-- approval events (action history). Before this, these three sent no email at all. A fuel request made
-- for a driver first waits for the driver's confirmation; the approver is asked once the driver signs.

create or replace function public.workflow_request_resource(p_table text)
returns text language sql immutable as $$
  select case p_table
    when 'leave_requests' then 'expenses.leave.requests'
    when 'vehicle_requests' then 'daily_use.trip_requests'
    when 'outstation_requests' then 'expenses.admin.outstation'
    when 'petty_cash_requests' then 'expenses.admin.petty_cash'
    when 'petty_cash_transactions' then 'expenses.admin.petty_cash'
    when 'timesheets' then 'expenses.timesheet'
    when 'maintenance_invoices' then 'expenses.maintenance.costs'
    when 'fuel_requests' then 'daily_use.fuel_log'
    when 'tyre_requests' then 'expenses.tyres'
    when 'wash_requests' then 'expenses.washing' end;
$$;

create or replace function public.workflow_current_step(p_table text, p_id uuid, out o_step text, out o_resource text)
returns record language plpgsql stable security definer set search_path = public as $$
declare
  v_status text;
begin
  if public.is_staged(p_table) then
    execute format('select status::text, coalesce(approval_step, ''approval'') from public.%I where id = $1 and deleted_at is null', p_table)
      into v_status, o_step using p_id;
    if v_status = 'submitted' then
      select s.resource into o_resource from public.staged_steps(p_table) s where s.step = o_step;
    else
      o_step := null;
    end if;
  elsif p_table = 'vehicle_requests' then
    select status::text into v_status from public.vehicle_requests where id = p_id and deleted_at is null;
    if v_status in ('submitted', 'approved') then
      select step, required_resource into o_step, o_resource from public.jmp_reviews
      where vehicle_request_id = p_id and decision is null and step in ('prepare', 'requester', 'hse_manager')
      order by step_order limit 1;
      if o_step is null and v_status = 'submitted' then
        o_step := 'approval'; o_resource := 'daily_use.trip_requests';
      end if;
    end if;
  elsif p_table in ('fuel_requests', 'tyre_requests', 'wash_requests') then
    -- One step: the approval.
    execute format('select status::text from public.%I where id = $1 and deleted_at is null', p_table) into v_status using p_id;
    -- A fuel request made for a driver waits for the driver to confirm and sign it before the approval.
    if v_status = 'submitted' and not exists (
      select 1 from public.driver_confirmations c where c.table_name = p_table and c.record_id = p_id and c.confirmed_at is null) then
      o_step := 'approval'; o_resource := public.workflow_request_resource(p_table);
    end if;
  end if;
end;
$$;

create or replace function public.workflow_request_summary(p_table text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  r record;
  v jsonb;
begin
  if p_table = 'leave_requests' then
    select l.*, coalesce(nullif(e.full_name, ''), d.full_name, c.full_name) as who, cat.name as category
      into r
    from public.leave_requests l
    left join public.profiles e on e.id = l.employee_id
    left join public.drivers d on d.id = l.driver_id
    left join public.profiles c on c.id = l.created_by
    left join public.leave_categories cat on cat.id = l.category_id
    where l.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', null,
      'summary', coalesce(r.category, 'Leave') || ', ' || to_char(r.date_from, 'DD Mon YYYY') || ' to ' || to_char(r.date_to, 'DD Mon YYYY'),
      'path', '/expenses/leave/requests/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Employee', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Leave type', 'value', coalesce(r.category, '')),
        jsonb_build_object('label', 'From', 'value', to_char(r.date_from, 'DD Mon YYYY')),
        jsonb_build_object('label', 'To', 'value', to_char(r.date_to, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Days', 'value', r.total_days::text)
      ) || case when coalesce(r.reason, '') <> '' then jsonb_build_array(jsonb_build_object('label', 'Reason', 'value', r.reason)) else '[]'::jsonb end);
  elsif p_table = 'vehicle_requests' then
    select q.*, coalesce(nullif(q.requester_name, ''), c.full_name) as who, coalesce(nullif(q.requester_phone, ''), c.phone) as who_phone
      into r
    from public.vehicle_requests q
    left join public.profiles c on c.id = q.created_by
    where q.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', initcap(r.trip_type) || ' trip to ' || coalesce(r.destination, '') || ' on ' || to_char(r.date_needed, 'DD Mon YYYY'),
      'path', '/daily-use/trip-requests/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Requested by', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Trip', 'value', case r.trip_type when 'long' then 'Long trip' else 'Short trip' end),
        jsonb_build_object('label', 'Date', 'value', to_char(r.date_needed, 'DD Mon YYYY') || coalesce(' to ' || to_char(r.date_to, 'DD Mon YYYY'), '')),
        jsonb_build_object('label', 'Time', 'value', coalesce(to_char(r.time_from, 'HH24:MI'), '') || coalesce(' to ' || to_char(r.time_to, 'HH24:MI'), '')),
        jsonb_build_object('label', 'Destination', 'value', coalesce(r.destination, '')),
        jsonb_build_object('label', 'Purpose', 'value', coalesce(r.purpose, '')),
        jsonb_build_object('label', 'People', 'value', coalesce(r.occupants::text, ''))
      ));
  elsif p_table = 'outstation_requests' then
    select o.*, d.full_name as driver_name, d.phone as driver_phone, c.full_name as who, c.phone as who_phone, v.registration
      into r
    from public.outstation_requests o
    left join public.drivers d on d.id = o.driver_id
    left join public.profiles c on c.id = o.created_by
    left join public.vehicles v on v.id = o.vehicle_id
    where o.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Outstation allowance for ' || coalesce(r.driver_name, 'a driver') || ', ' || coalesce(r.location, '') || ', ' || to_char(r.date_from, 'DD Mon YYYY') || ' to ' || to_char(r.date_to, 'DD Mon YYYY'),
      'path', '/administration/outstation/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Driver', 'value', coalesce(r.driver_name, '')),
        jsonb_build_object('label', 'Vehicle', 'value', coalesce(r.registration, '')),
        jsonb_build_object('label', 'Location', 'value', coalesce(r.location, '')),
        jsonb_build_object('label', 'From', 'value', to_char(r.date_from, 'DD Mon YYYY')),
        jsonb_build_object('label', 'To', 'value', to_char(r.date_to, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Days', 'value', coalesce(r.total_days::text, '')),
        jsonb_build_object('label', 'Allowance', 'value', 'TZS ' || to_char(coalesce(r.allowance_tzs, 0), 'FM999,999,999,990')),
        jsonb_build_object('label', 'Other expenses', 'value', 'TZS ' || to_char(coalesce(r.other_total_tzs, 0), 'FM999,999,999,990')),
        jsonb_build_object('label', 'Total cost', 'value', 'TZS ' || to_char(coalesce(r.total_cost_tzs, 0), 'FM999,999,999,990'))
      ));
  elsif p_table = 'petty_cash_requests' then
    select q.*, coalesce(nullif(q.requester_name, ''), c.full_name) as who, c.phone as who_phone
      into r
    from public.petty_cash_requests q
    left join public.profiles c on c.id = q.created_by
    where q.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Petty cash of TZS ' || to_char(coalesce(r.amount_approved_tzs, r.amount_requested_tzs), 'FM999,999,999,990') || coalesce(' for ' || nullif(r.purpose, ''), ''),
      'path', '/administration/petty-cash/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Requested by', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Position', 'value', coalesce(r.position, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.request_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Purpose', 'value', coalesce(r.purpose, '')),
        jsonb_build_object('label', 'Amount requested', 'value', 'TZS ' || to_char(r.amount_requested_tzs, 'FM999,999,999,990')),
        jsonb_build_object('label', 'Amount approved', 'value', case when r.amount_approved_tzs is null then '' else 'TZS ' || to_char(r.amount_approved_tzs, 'FM999,999,999,990') end)
      ));
  elsif p_table = 'petty_cash_transactions' then
    select x.*, q.requester_name, q.purpose as request_purpose, c.full_name as who, c.phone as who_phone
      into r
    from public.petty_cash_transactions x
    join public.petty_cash_requests q on q.id = x.petty_cash_request_id
    left join public.profiles c on c.id = x.created_by
    where x.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, r.requester_name, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', coalesce(r.description, '') || ', TZS ' || to_char(r.amount_tzs, 'FM999,999,999,990') || ' on ' || to_char(r.txn_date, 'DD Mon YYYY'),
      'path', '/administration/petty-cash/transactions/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Spent by', 'value', coalesce(r.who, r.requester_name, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.txn_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Description', 'value', coalesce(r.description, '')),
        jsonb_build_object('label', 'Quantity', 'value', trim(to_char(r.quantity, 'FM999,999,990.##')) || coalesce(' ' || nullif(r.unit, ''), '')),
        jsonb_build_object('label', 'Amount', 'value', 'TZS ' || to_char(r.amount_tzs, 'FM999,999,999,990')),
        jsonb_build_object('label', 'Petty cash for', 'value', coalesce(r.request_purpose, ''))
      ));
  elsif p_table = 'timesheets' then
    select ts.*, c.full_name as who, c.phone as who_phone,
      (select coalesce(sum(d.total_hours), 0) from public.timesheet_days d where d.timesheet_id = ts.id and d.deleted_at is null) as hours,
      (select coalesce(sum(d.overtime_hours), 0) from public.timesheet_days d where d.timesheet_id = ts.id and d.deleted_at is null) as ot,
      (select coalesce(sum(d.special_overtime_hours), 0) from public.timesheet_days d where d.timesheet_id = ts.id and d.deleted_at is null) as sot
      into r
    from public.timesheets ts
    left join public.profiles c on c.id = ts.created_by
    where ts.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Timesheet of ' || coalesce(r.employee_name, '') || ' for ' || to_char(r.period_month, 'FMMonth YYYY'),
      'path', '/expenses/timesheet/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Employee', 'value', coalesce(r.employee_name, '')),
        jsonb_build_object('label', 'Employee no', 'value', coalesce(r.employment_number, '')),
        jsonb_build_object('label', 'Position', 'value', coalesce(r.job_title, '')),
        jsonb_build_object('label', 'Month', 'value', to_char(r.period_month, 'FMMonth YYYY')),
        jsonb_build_object('label', 'Hours worked', 'value', trim(to_char(r.hours, 'FM999,990.##'))),
        jsonb_build_object('label', 'Overtime', 'value', trim(to_char(r.ot, 'FM999,990.##')) || ' h'),
        jsonb_build_object('label', 'Special overtime', 'value', trim(to_char(r.sot, 'FM999,990.##')) || ' h'),
        jsonb_build_object('label', 'Recorded by', 'value', coalesce(nullif(r.coordinator_name, ''), r.who, ''))
      ));
  elsif p_table = 'maintenance_invoices' then
    select i.*, c.full_name as who, c.phone as who_phone, ve.registration, trim(coalesce(ve.make, '') || ' ' || coalesce(ve.model, '')) as make_model
      into r
    from public.maintenance_invoices i
    left join public.profiles c on c.id = i.created_by
    left join public.vehicles ve on ve.id = i.vehicle_id
    where i.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Invoice ' || coalesce(r.invoice_number, '') || ' from ' || coalesce(r.service_provider, '') || ', ' || coalesce(r.registration, '') || ', TZS ' || to_char(r.amount_tzs, 'FM999,999,999,990'),
      'path', '/expenses/maintenance/costs/invoices/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Invoice', 'value', coalesce(r.invoice_number, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.invoice_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Vehicle', 'value', coalesce(r.registration, '') || coalesce(' (' || nullif(r.make_model, '') || ')', '')),
        jsonb_build_object('label', 'Service provider', 'value', coalesce(r.service_provider, '')),
        jsonb_build_object('label', 'Labour charge', 'value', 'TZS ' || to_char(r.labour_tzs, 'FM999,999,999,990')),
        jsonb_build_object('label', 'Spare parts', 'value', 'TZS ' || to_char(r.parts_tzs, 'FM999,999,999,990')),
        jsonb_build_object('label', 'Amount', 'value', 'TZS ' || to_char(r.amount_tzs, 'FM999,999,999,990'))
      ));
  elsif p_table = 'fuel_requests' then
    select q.*, coalesce(d.full_name, c.full_name) as who, coalesce(d.phone, c.phone) as who_phone, ve.registration
      into r
    from public.fuel_requests q
    left join public.drivers d on d.id = q.driver_id
    left join public.profiles c on c.id = q.created_by
    left join public.vehicles ve on ve.id = q.vehicle_id
    where q.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Fuel for ' || coalesce(r.registration, 'a vehicle') || coalesce(', ' || trim(to_char(r.fuel_required_l, 'FM999,990.##')) || ' L', '') || ', ' || to_char(r.request_date, 'DD Mon YYYY'),
      'path', '/daily-use/fuel-requests/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Driver', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Vehicle', 'value', coalesce(r.registration, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.request_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Odometer', 'value', case when r.current_odometer is null then '' else trim(to_char(r.current_odometer, 'FM999,999,990')) || ' km' end),
        jsonb_build_object('label', 'Fuel requested', 'value', case when r.fuel_required_l is null then '' else trim(to_char(r.fuel_required_l, 'FM999,990.##')) || ' L' end)
      ));
  elsif p_table = 'tyre_requests' then
    select q.*, coalesce(d.full_name, c.full_name) as who, coalesce(d.phone, c.phone) as who_phone, ve.registration
      into r
    from public.tyre_requests q
    left join public.drivers d on d.id = q.driver_id
    left join public.profiles c on c.id = q.created_by
    left join public.vehicles ve on ve.id = q.vehicle_id
    where q.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', r.quantity::text || ' tyre' || case when r.quantity = 1 then '' else 's' end || ' for ' || coalesce(r.registration, 'a vehicle') || ', TZS ' || to_char(coalesce(r.total_cost_tzs, 0), 'FM999,999,999,990'),
      'path', '/expenses/tyres/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Driver', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Vehicle', 'value', coalesce(r.registration, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.request_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Odometer', 'value', case when r.odometer_km is null then '' else trim(to_char(r.odometer_km, 'FM999,999,990')) || ' km' end),
        jsonb_build_object('label', 'Tyre', 'value', concat_ws(', ', nullif(r.tyre_size, ''), nullif(r.tyre_make, ''), nullif(r.tyre_brand, ''))),
        jsonb_build_object('label', 'Quantity', 'value', r.quantity::text),
        jsonb_build_object('label', 'Total cost', 'value', 'TZS ' || to_char(coalesce(r.total_cost_tzs, 0), 'FM999,999,999,990'))
      ));
  elsif p_table = 'wash_requests' then
    select q.*, coalesce(d.full_name, c.full_name) as who, coalesce(d.phone, c.phone) as who_phone, ve.registration
      into r
    from public.wash_requests q
    left join public.drivers d on d.id = q.driver_id
    left join public.profiles c on c.id = q.created_by
    left join public.vehicles ve on ve.id = q.vehicle_id
    where q.id = p_id;
    if r.id is null then return null; end if;
    v := jsonb_build_object(
      'requester', coalesce(r.who, ''),
      'requester_id', r.created_by,
      'requester_phone', r.who_phone,
      'summary', 'Car wash for ' || coalesce(r.registration, 'a vehicle') || ', TZS ' || to_char(coalesce(r.cost_tzs, 0), 'FM999,999,999,990'),
      'path', '/expenses/washing/' || p_id,
      'details', jsonb_build_array(
        jsonb_build_object('label', 'Driver', 'value', coalesce(r.who, '')),
        jsonb_build_object('label', 'Vehicle', 'value', coalesce(r.registration, '')),
        jsonb_build_object('label', 'Date', 'value', to_char(r.request_date, 'DD Mon YYYY')),
        jsonb_build_object('label', 'Wash', 'value', array_to_string(coalesce(nullif(r.category_names, '{}'), r.categories), ', ')),
        jsonb_build_object('label', 'Service provider', 'value', coalesce(r.service_provider, '')),
        jsonb_build_object('label', 'Cost', 'value', 'TZS ' || to_char(coalesce(r.cost_tzs, 0), 'FM999,999,999,990'))
      ));
  else
    return null;
  end if;
  return v;
end;
$$;

-- The driver's confirmation of a fuel request made for them: then the approval request goes out.
create or replace function public.driver_confirmation_sign(p_token text, p_signature jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.driver_confirmations;
  v_sig jsonb;
begin
  select * into c from public.driver_confirmations where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') for update;
  if c.id is null then raise exception 'This link is not valid' using errcode = '22023', hint = 'link_not_found'; end if;
  if c.confirmed_at is not null then raise exception 'Already confirmed' using errcode = '22023', hint = 'link_done'; end if;
  if c.expires_at < now() then raise exception 'This link has expired' using errcode = '22023', hint = 'link_expired'; end if;
  if p_signature is null then raise exception 'A signature is required' using errcode = '22023', hint = 'signature_required'; end if;
  v_sig := p_signature || jsonb_build_object('signed_at', now(), 'via', 'link');
  update public.driver_confirmations set confirmed_at = now(), signature = v_sig where id = c.id;
  perform public.audit_write('driver_confirm', c.table_name, c.record_id::text, null,
    jsonb_build_object('driver_id', c.driver_id, 'employee_id', c.employee_id, 'confirmed_at', now()), c.company_id);
  if c.table_name = 'timesheets' then
    perform public.timesheet_employee_signed(c.record_id, v_sig);
  elsif c.table_name = 'fuel_requests' then
    -- Confirmed by the driver: now the approver is asked (email and SMS with the link).
    perform public.workflow_notify_step(c.table_name, c.record_id);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

alter table public.approval_links drop constraint if exists approval_links_table_name_check;
alter table public.approval_links add constraint approval_links_table_name_check check (table_name in ('leave_requests', 'vehicle_requests', 'outstation_requests', 'petty_cash_requests', 'petty_cash_transactions', 'timesheets', 'maintenance_invoices', 'fuel_requests', 'tyre_requests', 'wash_requests'));

drop trigger if exists fuel_requests_workflow on public.fuel_requests;
create trigger fuel_requests_workflow after insert or update of status on public.fuel_requests
  for each row execute function public.requests_workflow_after();
drop trigger if exists tyre_requests_workflow on public.tyre_requests;
create trigger tyre_requests_workflow after insert or update of status on public.tyre_requests
  for each row execute function public.requests_workflow_after();
drop trigger if exists wash_requests_workflow on public.wash_requests;
create trigger wash_requests_workflow after insert or update of status on public.wash_requests
  for each row execute function public.requests_workflow_after();
