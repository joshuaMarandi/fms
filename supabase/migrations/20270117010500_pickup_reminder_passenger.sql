-- The pickup reminder (shortly before departure, Company settings: pickup reminder minutes) now also goes
-- to the person being picked up: the requester of an approved vehicle request (email and SMS, to their
-- account), and each traveller of a Travel coordination departure (by the email and phone on it). They
-- are told who is coming: the driver, their phone and the vehicle.

create or replace function public.queue_pickup_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  t record;
  n integer := 0;
begin
  -- Trip requests: approved, with a driver, departing within the company's lead time.
  for r in
    select a.id as assignment_id, a.company_id, q.id as request_id, d.profile_id, d.email, d.phone, d.full_name,
           coalesce(nullif(q.requester_name, ''), p.full_name, '') as person, coalesce(q.requester_phone, p.phone, '') as person_phone,
           coalesce(q.destination, '') as place, coalesce(q.departure_time, q.time_from) as at_time, q.date_needed as at_date,
           v.registration, c.name as company_name, p.id as requester_id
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
    -- The person who asked for the vehicle: their driver is on the way.
    if r.requester_id is not null then
      perform public.workflow_enqueue(r.company_id, r.requester_id, null, nullif(r.person_phone, ''), 'pickup_reminder_passenger', jsonb_build_object(
        'name', coalesce(nullif(split_part(trim(r.person), ' ', 1), ''), 'there'),
        'company', coalesce(r.company_name, ''),
        'driver', coalesce(r.full_name, ''),
        'driver_phone', coalesce(r.phone, ''),
        'place', r.place,
        'time', to_char(r.at_time, 'HH24:MI'),
        'vehicle', coalesce(r.registration, ''),
        'record_table', 'vehicle_requests',
        'record_id', r.request_id,
        'path', '/daily-use/trip-requests/' || r.request_id));
    end if;
    update public.vehicle_assignments set pickup_reminded_at = now() where id = r.assignment_id;
    n := n + 1;
  end loop;

  -- Travel coordination: departures with a driver and a pickup time.
  for r in
    select m.id, m.company_id, d.profile_id, d.email, d.phone, d.full_name, m.travellers, coalesce(m.traveller_phone, '') as person_phone,
           coalesce(m.pickup_from, '') as place, m.pickup_time, v.registration, c.name as company_name, nullif(trim(coalesce(m.traveller_email, '')), '') as traveller_email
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
    -- Each traveller (no account: by their email and phone on the departure).
    for t in
      select x.name, x.email, x.phone from public.travel_travellers x where x.movement_id = r.id and x.deleted_at is null
      union all
      select coalesce(r.travellers, ''), r.traveller_email, r.person_phone
      where not exists (select 1 from public.travel_travellers x where x.movement_id = r.id and x.deleted_at is null)
    loop
      perform public.workflow_enqueue(r.company_id, null, t.email, t.phone, 'pickup_reminder_passenger', jsonb_build_object(
        'name', coalesce(nullif(split_part(trim(coalesce(t.name, '')), ' ', 1), ''), 'there'),
        'company', coalesce(r.company_name, ''),
        'driver', coalesce(r.full_name, ''),
        'driver_phone', coalesce(r.phone, ''),
        'place', r.place,
        'time', to_char(r.pickup_time, 'HH24:MI'),
        'vehicle', coalesce(r.registration, ''),
        'record_table', 'travel_movements',
        'record_id', r.id));
    end loop;
    update public.travel_movements set pickup_reminded_at = now() where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.queue_pickup_reminders() from public, anon, authenticated;
grant execute on function public.queue_pickup_reminders() to service_role;
