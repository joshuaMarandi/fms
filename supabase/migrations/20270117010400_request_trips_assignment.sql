-- A vehicle request, its assignment and its trips are one thing:
--   * Every trip a driver starts (Depart) serves an approved vehicle request assigned to them; the trip
--     is kept with the request (km_log_trips.vehicle_request_id) and the vehicle is the assigned one.
--   * The driver ends the assignment (End assignment) once no trip is on its way: the request becomes
--     Completed, and the requester (with the trip approvers copied) is told by email and SMS.
--   * The request page shows its trips, the total km and time, and whether a trip is on its way.
-- Trips recorded with the KM log form are unchanged (not linked to a request).

alter table public.km_log_trips add column if not exists vehicle_request_id uuid references public.vehicle_requests(id) on delete set null;
create index if not exists km_log_trips_request_idx on public.km_log_trips (vehicle_request_id) where vehicle_request_id is not null and deleted_at is null;
alter table public.vehicle_requests
  add column if not exists completed_at timestamptz,
  add column if not exists completed_by uuid;

-- The signed-in driver's open assignments: approved vehicle requests with them as the driver and a
-- vehicle assigned, whose journey management plan (long trips) is fully signed.
create or replace function public.driver_assignments()
returns table (request_id uuid, vehicle_id uuid, registration text, destination text, date_needed date, date_to date,
  time_from time, requester text, trip_type text, trips integer, on_trip boolean)
language sql stable security definer set search_path = public as $$
  with me as (
    select p.driver_id from public.profiles p where p.id = auth.uid() and p.is_active and p.driver_id is not null
  )
  select q.id, va.vehicle_id, v.registration, q.destination, q.date_needed, q.date_to, q.time_from,
         coalesce(nullif(q.requester_name, ''), c.full_name), q.trip_type::text,
         (select count(*)::integer from public.km_log_trips t where t.vehicle_request_id = q.id and t.deleted_at is null),
         exists (select 1 from public.km_log_trips t where t.vehicle_request_id = q.id and t.deleted_at is null and t.km_end is null)
  from public.vehicle_requests q
  join lateral (
    select a.driver_id, a.vehicle_id from public.vehicle_assignments a
    where a.vehicle_request_id = q.id and a.deleted_at is null
    order by a.assigned_at desc limit 1
  ) va on true
  join public.vehicles v on v.id = va.vehicle_id
  left join public.profiles c on c.id = q.created_by
  where q.company_id = public.my_company_id() and q.deleted_at is null and q.status = 'approved'
    and va.driver_id = (select driver_id from me)
    and not exists (select 1 from public.jmp_reviews j
                    where j.vehicle_request_id = q.id and j.step in ('prepare', 'requester', 'hse_manager')
                      and j.decision is distinct from 'approved')
  order by q.date_needed, q.time_from nulls last;
$$;
revoke all on function public.driver_assignments() from public, anon;
grant execute on function public.driver_assignments() to authenticated;

-- Depart: now for one of the driver's assignments (p_request), with its vehicle.
drop function if exists public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text);
create or replace function public.driver_trip_depart(p_vehicle uuid, p_location text, p_lat double precision default null,
  p_lng double precision default null, p_accuracy numeric default null, p_source text default 'gps', p_request uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_driver uuid := (select driver_id from public.profiles where id = auth.uid() and is_active);
  v_company uuid := public.my_company_id();
  v_now timestamp := now() at time zone 'Africa/Dar_es_Salaam';
  v_km numeric;
  v_reg text;
  v_log uuid;
  v_seq integer;
  v_id uuid;
  v_open record;
  v_assigned uuid;
begin
  if v_driver is null or not public.has_permission('daily_use.km_log', 'create') then
    raise exception 'Only a driver can start a trip here; record the trip with the KM log form.' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_location, '')), '') is null then
    raise exception 'Enter where you are leaving from.' using errcode = '23502';
  end if;
  if length(trim(p_location)) > 200 then
    raise exception 'The place name is too long (200 characters at most).' using errcode = '22001';
  end if;
  if not public.trip_position_ok(p_lat, p_lng, p_accuracy) then
    raise exception 'The location from the phone is not valid. Press Locate again or type the place.' using errcode = '22023';
  end if;
  -- Every trip serves an approved vehicle request assigned to this driver: its vehicle is the one driven.
  if p_request is null then
    raise exception 'Choose the vehicle request this trip is for. A trip needs an approved vehicle request with you as the driver.' using errcode = '23502';
  end if;
  select a.vehicle_id into v_assigned from public.driver_assignments() a where a.request_id = p_request;
  if v_assigned is null then
    raise exception 'This vehicle request is not an open assignment of yours (approved, with you as the driver).' using errcode = '42501';
  end if;
  p_vehicle := v_assigned;
  -- One at a time per driver and per vehicle: a second tap waits here, then sees the first trip.
  perform pg_advisory_xact_lock(hashtextextended('driver_trip:' || v_driver::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('vehicle_trip:' || p_vehicle::text, 0));
  select o.registration, o.departing_location into v_open from public.driver_open_trip() o;
  if found then
    raise exception 'You are already on a trip with % from %. Say you have arrived first.', v_open.registration, v_open.departing_location using errcode = '23505';
  end if;
  select v.registration, v.odometer_km into v_reg, v_km from public.vehicles v where v.id = p_vehicle and v.deleted_at is null and v.company_id = v_company;
  if v_reg is null then
    raise exception 'Vehicle not found.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
             where l.vehicle_id = p_vehicle and l.deleted_at is null and t.deleted_at is null and t.km_end is null) then
    raise exception '% is already on a trip.', v_reg using errcode = '23505';
  end if;
  -- The km start: the km end of the vehicle's last trip (as the KM log form takes it), else its odometer.
  v_km := coalesce((select t.km_end from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
                    where l.vehicle_id = p_vehicle and t.deleted_at is null and l.deleted_at is null and t.km_end is not null
                    order by l.log_date desc, t.km_end desc limit 1), v_km);
  if v_km is null then
    raise exception '% has no km reading yet: record its first trip with the KM log form.', v_reg using errcode = '23502';
  end if;

  -- Today's log of the vehicle (one per vehicle and day, whoever drove it first), made if there is none.
  select id into v_log from public.km_logs where vehicle_id = p_vehicle and log_date = v_now::date and deleted_at is null;
  if v_log is null then
    insert into public.km_logs (company_id, vehicle_id, driver_id, log_date)
    values (v_company, p_vehicle, v_driver, v_now::date)
    returning id into v_log;
  end if;
  select coalesce(max(seq), 0) + 1 into v_seq from public.km_log_trips where km_log_id = v_log;
  insert into public.km_log_trips (company_id, km_log_id, seq, departing_location, departure_time, km_start, departed_at,
    departure_lat, departure_lng, departure_accuracy_m, departure_source, vehicle_request_id)
  values (v_company, v_log, v_seq, trim(p_location), v_now::time(0), v_km, now(),
    p_lat, p_lng, round(p_accuracy, 1), case when p_source = 'typed' then 'typed' else 'gps' end, p_request)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text, uuid) from public, anon;
grant execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text, uuid) to authenticated;

-- End assignment: the driver says the vehicle request is done (no trip on its way).
create or replace function public.driver_end_assignment(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a record;
  q public.vehicle_requests;
  v_km numeric;
  v_trips integer;
  v_minutes numeric;
  v_driver_name text;
  v_company_name text;
  v_summary jsonb;
  v_cc text[];
begin
  select * into a from public.driver_assignments() x where x.request_id = p_request;
  if a.request_id is null then
    raise exception 'This vehicle request is not an open assignment of yours.' using errcode = '42501';
  end if;
  if a.on_trip then
    raise exception 'A trip of this request is still on its way. Say you have arrived first.' using errcode = '23514';
  end if;
  select coalesce(sum(t.km_end - t.km_start), 0), count(*),
         coalesce(sum(extract(epoch from (t.arrived_at - t.departed_at)) / 60), 0)
    into v_km, v_trips, v_minutes
  from public.km_log_trips t where t.vehicle_request_id = p_request and t.deleted_at is null and t.km_end is not null;

  perform set_config('fms.approving', 'on', true);
  update public.vehicle_requests set status = 'completed', completed_at = now(), completed_by = auth.uid()
  where id = p_request and status = 'approved'
  returning * into q;
  if q.id is null then
    raise exception 'This vehicle request is no longer open.' using errcode = '23514';
  end if;

  select full_name into v_driver_name from public.profiles where id = auth.uid();
  select name into v_company_name from public.companies where id = q.company_id;
  v_summary := public.workflow_request_summary('vehicle_requests', q.id);
  select array_agg(x.email order by x.rank) into v_cc
  from public.workflow_approvers(q.company_id, 'daily_use.trip_requests', q.created_by) x
  where x.email is not null and x.wants_email;
  perform public.workflow_enqueue(q.company_id, q.created_by, null, v_summary ->> 'requester_phone', 'assignment_completed', jsonb_build_object(
    'record_table', 'vehicle_requests',
    'record_id', q.id,
    'name', coalesce(nullif(split_part(coalesce(v_summary ->> 'requester', ''), ' ', 1), ''), 'there'),
    'company', coalesce(v_company_name, ''),
    'summary', v_summary ->> 'summary',
    'details', v_summary -> 'details',
    'driver', coalesce(v_driver_name, ''),
    'vehicle', coalesce(a.registration, ''),
    'trips', v_trips::text,
    'km', trim(to_char(v_km, 'FM999,999,990')),
    'time', case when v_minutes >= 60 then floor(v_minutes / 60)::text || ' h ' || round(v_minutes)::integer % 60 || ' min' else round(v_minutes)::text || ' min' end,
    'cc', coalesce(to_jsonb(v_cc), '[]'::jsonb),
    'path', v_summary ->> 'path'));
  return jsonb_build_object('ok', true, 'trips', v_trips, 'km', v_km);
end;
$$;
revoke all on function public.driver_end_assignment(uuid) from public, anon;
grant execute on function public.driver_end_assignment(uuid) to authenticated;

-- The trips of a vehicle request, for its page: each trip, the totals and the trip on its way.
create or replace function public.request_trip_runs(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  q public.vehicle_requests;
  v_driver uuid;
  v_out jsonb;
begin
  select * into q from public.vehicle_requests where id = p_id and deleted_at is null;
  if q.id is null or q.company_id is distinct from public.my_company_id() then
    return null;
  end if;
  select a.driver_id into v_driver from public.vehicle_assignments a
  where a.vehicle_request_id = p_id and a.deleted_at is null order by a.assigned_at desc limit 1;
  if not public.has_permission('daily_use.trip_requests', 'view') and q.created_by is distinct from auth.uid()
     and v_driver is distinct from (select driver_id from public.profiles where id = auth.uid()) then
    return null;
  end if;
  select jsonb_build_object(
    'trips', coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'from', t.departing_location, 'to', t.destination,
        'departed_at', t.departed_at, 'arrived_at', t.arrived_at,
        'departure_time', t.departure_time, 'arrival_time', t.arrival_time, 'log_date', l.log_date,
        'km_start', t.km_start, 'km_end', t.km_end, 'km', case when t.km_end is null then null else t.km_end - t.km_start end,
        'from_lat', t.departure_lat, 'from_lng', t.departure_lng, 'to_lat', t.arrival_lat, 'to_lng', t.arrival_lng,
        'driver', pr.full_name)
      order by coalesce(t.departed_at, l.log_date::timestamptz), t.seq), '[]'::jsonb),
    'total_km', coalesce(sum(t.km_end - t.km_start) filter (where t.km_end is not null), 0),
    'total_minutes', coalesce(round(sum(extract(epoch from (t.arrived_at - t.departed_at)) / 60) filter (where t.arrived_at is not null)), 0),
    'on_trip', bool_or(t.km_end is null),
    'completed_at', q.completed_at,
    'completed_by', (select full_name from public.profiles where id = q.completed_by))
    into v_out
  from public.km_log_trips t
  join public.km_logs l on l.id = t.km_log_id and l.deleted_at is null
  left join public.profiles pr on pr.id = t.created_by
  where t.vehicle_request_id = p_id and t.deleted_at is null;
  return v_out;
end;
$$;
revoke all on function public.request_trip_runs(uuid) from public, anon;
grant execute on function public.request_trip_runs(uuid) to authenticated;
