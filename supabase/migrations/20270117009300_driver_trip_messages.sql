-- Drivers are told about their trips:
-- (1) when a trip request is approved with them as the driver (or the driver is changed), an email
--     and SMS with the requester, place, date and time, vehicle and a link;
-- (2) a reminder to pick the requester (trip requests) or the traveller (Travel coordination
--     departures) shortly before the departure time: 10 minutes by default, changed in Company
--     settings ("pickup_reminder_minutes", 0 turns it off). Queued by queue_pickup_reminders(),
--     which the messages cron runs every few minutes.

-- ---------------------------------------------------------------------------
-- (1) Trip assigned
-- ---------------------------------------------------------------------------
create or replace function public.vehicle_assignment_notify_driver()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_req public.vehicle_requests;
  v_drv public.drivers;
  v_reg text;
  v_company text;
  v_time time;
begin
  if new.driver_id is null or new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.driver_id is not distinct from old.driver_id then
    return new;
  end if;
  select * into v_req from public.vehicle_requests where id = new.vehicle_request_id and deleted_at is null;
  select * into v_drv from public.drivers where id = new.driver_id and deleted_at is null and is_active;
  if v_req.id is null or v_drv.id is null then
    return new;
  end if;
  select registration into v_reg from public.vehicles where id = new.vehicle_id;
  select name into v_company from public.companies where id = new.company_id;
  v_time := coalesce(v_req.departure_time, v_req.time_from);
  perform public.workflow_enqueue(new.company_id, v_drv.profile_id, v_drv.email, v_drv.phone, 'trip_assigned', jsonb_build_object(
    'name', coalesce(nullif(split_part(trim(v_drv.full_name), ' ', 1), ''), 'there'),
    'company', coalesce(v_company, ''),
    'requester', coalesce(nullif(v_req.requester_name, ''), (select full_name from public.profiles where id = v_req.created_by), ''),
    'requester_phone', coalesce(v_req.requester_phone, ''),
    'destination', coalesce(v_req.destination, ''),
    'date', to_char(v_req.date_needed, 'DD Mon YYYY'),
    'time', coalesce(to_char(v_time, 'HH24:MI'), ''),
    'vehicle', coalesce(v_reg, ''),
    'record_table', 'vehicle_requests',
    'record_id', v_req.id,
    'path', '/dashboard'));
  return new;
end;
$$;

drop trigger if exists vehicle_assignment_notify_driver on public.vehicle_assignments;
create trigger vehicle_assignment_notify_driver after insert or update of driver_id on public.vehicle_assignments
  for each row execute function public.vehicle_assignment_notify_driver();

-- ---------------------------------------------------------------------------
-- (2) Pickup reminder
-- ---------------------------------------------------------------------------
alter table public.vehicle_assignments add column if not exists pickup_reminded_at timestamptz;
alter table public.travel_movements add column if not exists pickup_reminded_at timestamptz;

create or replace function public.queue_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
begin
  -- Trip requests: approved, with a driver, departing within the company's lead time.
  for r in
    select a.id as assignment_id, a.company_id, q.id as request_id, d.profile_id, d.email, d.phone, d.full_name,
           coalesce(nullif(q.requester_name, ''), p.full_name, '') as person, coalesce(q.requester_phone, p.phone, '') as person_phone,
           coalesce(q.destination, '') as place, coalesce(q.departure_time, q.time_from) as at_time, q.date_needed as at_date,
           v.registration, c.name as company_name
    from public.vehicle_assignments a
    join public.vehicle_requests q on q.id = a.vehicle_request_id and q.deleted_at is null and q.status = 'approved'
    join public.drivers d on d.id = a.driver_id and d.deleted_at is null and d.is_active
    join public.companies c on c.id = a.company_id
    left join public.profiles p on p.id = coalesce(q.requester_id, q.created_by)
    left join public.vehicles v on v.id = a.vehicle_id
    where a.deleted_at is null and a.pickup_reminded_at is null
      and coalesce(q.departure_time, q.time_from) is not null
      and coalesce((c.settings ->> 'pickup_reminder_minutes')::integer, 10) > 0
      and ((q.date_needed + coalesce(q.departure_time, q.time_from)) at time zone 'Africa/Dar_es_Salaam')
          between now() and now() + make_interval(mins => coalesce((c.settings ->> 'pickup_reminder_minutes')::integer, 10))
  loop
    perform public.workflow_enqueue(r.company_id, r.profile_id, r.email, r.phone, 'pickup_reminder', jsonb_build_object(
      'name', coalesce(nullif(split_part(trim(r.full_name), ' ', 1), ''), 'there'),
      'company', coalesce(r.company_name, ''),
      'person', r.person,
      'person_phone', r.person_phone,
      'place', r.place,
      'time', to_char(r.at_time, 'HH24:MI'),
      'vehicle', coalesce(r.registration, ''),
      'record_table', 'vehicle_requests',
      'record_id', r.request_id,
      'path', '/dashboard'));
    update public.vehicle_assignments set pickup_reminded_at = now() where id = r.assignment_id;
    n := n + 1;
  end loop;

  -- Travel coordination: departures with a driver and a pickup time.
  for r in
    select m.id, m.company_id, d.profile_id, d.email, d.phone, d.full_name, m.travellers, coalesce(m.traveller_phone, '') as person_phone,
           coalesce(m.pickup_from, '') as place, m.pickup_time, v.registration, c.name as company_name
    from public.travel_movements m
    join public.drivers d on d.id = m.driver_id and d.deleted_at is null and d.is_active
    join public.companies c on c.id = m.company_id
    left join public.vehicles v on v.id = m.vehicle_id
    where m.deleted_at is null and m.direction = 'departure' and m.pickup_time is not null and m.pickup_reminded_at is null
      and coalesce((c.settings ->> 'pickup_reminder_minutes')::integer, 10) > 0
      and ((m.travel_date + m.pickup_time) at time zone 'Africa/Dar_es_Salaam')
          between now() and now() + make_interval(mins => coalesce((c.settings ->> 'pickup_reminder_minutes')::integer, 10))
  loop
    perform public.workflow_enqueue(r.company_id, r.profile_id, r.email, r.phone, 'pickup_reminder', jsonb_build_object(
      'name', coalesce(nullif(split_part(trim(r.full_name), ' ', 1), ''), 'there'),
      'company', coalesce(r.company_name, ''),
      'person', coalesce(r.travellers, ''),
      'person_phone', r.person_phone,
      'place', r.place,
      'time', to_char(r.pickup_time, 'HH24:MI'),
      'vehicle', coalesce(r.registration, ''),
      'record_table', 'travel_movements',
      'record_id', r.id,
      'path', '/dashboard'));
    update public.travel_movements set pickup_reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_pickup_reminders() from public, anon, authenticated;
grant execute on function public.queue_pickup_reminders() to service_role;

-- A changed departure time or date: the reminder goes again for the new time.
create or replace function public.vehicle_requests_reset_pickup_reminder()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.date_needed is distinct from old.date_needed or new.departure_time is distinct from old.departure_time or new.time_from is distinct from old.time_from then
    update public.vehicle_assignments set pickup_reminded_at = null where vehicle_request_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists vehicle_requests_reset_pickup_reminder on public.vehicle_requests;
create trigger vehicle_requests_reset_pickup_reminder after update of date_needed, departure_time, time_from on public.vehicle_requests
  for each row execute function public.vehicle_requests_reset_pickup_reminder();

create or replace function public.travel_movements_reset_pickup_reminder()
returns trigger language plpgsql as $$
begin
  if new.travel_date is distinct from old.travel_date or new.pickup_time is distinct from old.pickup_time or new.driver_id is distinct from old.driver_id then
    new.pickup_reminded_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists travel_movements_reset_pickup_reminder on public.travel_movements;
create trigger travel_movements_reset_pickup_reminder before update of travel_date, pickup_time, driver_id on public.travel_movements
  for each row execute function public.travel_movements_reset_pickup_reminder();

-- ---------------------------------------------------------------------------
-- Company setting: minutes before departure (0 = off)
-- ---------------------------------------------------------------------------
create or replace function public.set_company_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_key not in ('jmp_method', 'finance_emails', 'night_allowance_tzs', 'meal_allowance', 'travel_keep_days', 'travel_auto_send', 'pickup_reminder_minutes') then
    raise exception 'Unknown setting %', p_key using errcode = '22023';
  end if;
  if not public.has_permission('settings.company', 'edit') then
    raise exception 'You cannot change company settings' using errcode = '42501', hint = 'permission_denied';
  end if;
  if p_key = 'meal_allowance' and (p_value #>> '{}') not in ('per_shift', 'none', 'typed') then
    raise exception 'Choose how the meal allowance is paid' using errcode = '22023';
  end if;
  if p_key = 'travel_auto_send' and (p_value is null or jsonb_typeof(p_value) <> 'boolean') then
    raise exception 'Choose on or off' using errcode = '22023';
  end if;
  if p_key = 'pickup_reminder_minutes' and (p_value is null or jsonb_typeof(p_value) <> 'number'
       or (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric)
       or (p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > 240) then
    raise exception 'Remind 0 to 240 minutes before departure' using errcode = '22023';
  end if;
  if p_key = 'travel_keep_days' and p_value is not null and jsonb_typeof(p_value) <> 'null' then
    if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric <> trunc((p_value #>> '{}')::numeric)
       or (p_value #>> '{}')::numeric < 1 or (p_value #>> '{}')::numeric > 3650 then
      raise exception 'Keep travel records for 1 to 3650 days' using errcode = '22023';
    end if;
  end if;
  if p_key = 'travel_keep_days' and (p_value is null or jsonb_typeof(p_value) = 'null') then
    update public.companies set settings = coalesce(settings, '{}'::jsonb) - 'travel_keep_days' where id = public.my_company_id();
    return;
  end if;
  update public.companies set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object(p_key, p_value) where id = public.my_company_id();
end;
$$;
