-- Driver trips: speed and safety.
--   * Indexes: trips by their log (every trip saved re-adds the day's totals; the vehicle's last km
--     is read on every KM log form, Depart and vehicle list), and fuel by vehicle (last refuel).
--   * Depart: two taps at once (two phones, or two drivers on one vehicle) cannot start two trips;
--     the place is kept short and the position must be a real one.
--   * Arrive: same checks on the place and position.
--   * driver_vehicle_choices: not while the company is blocked or the system is in maintenance.
-- Re-runnable.

create index if not exists km_log_trips_log_idx on public.km_log_trips (km_log_id) where deleted_at is null;
create index if not exists fuel_requests_vehicle_date_idx on public.fuel_requests (vehicle_id, request_date desc, created_at desc) where deleted_at is null;
create index if not exists fuel_issues_vehicle_date_idx on public.fuel_issues (vehicle_id, issue_date desc, created_at desc) where deleted_at is null;

-- A position from the phone, or none: never half of one or one off the globe.
create or replace function public.trip_position_ok(p_lat double precision, p_lng double precision, p_accuracy numeric)
returns boolean language sql immutable as $$
  select coalesce((p_lat is null and p_lng is null)
      or (p_lat between -90 and 90 and p_lng between -180 and 180 and (p_accuracy is null or p_accuracy between 0 and 1000000)), false);
$$;

create or replace function public.driver_trip_depart(p_vehicle uuid, p_location text, p_lat double precision default null,
  p_lng double precision default null, p_accuracy numeric default null, p_source text default 'gps')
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
    departure_lat, departure_lng, departure_accuracy_m, departure_source)
  values (v_company, v_log, v_seq, trim(p_location), v_now::time(0), v_km, now(),
    p_lat, p_lng, round(p_accuracy, 1), case when p_source = 'typed' then 'typed' else 'gps' end)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text) from public, anon;
grant execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text) to authenticated;

create or replace function public.driver_trip_arrive(p_trip uuid, p_km_end numeric, p_destination text, p_lat double precision default null,
  p_lng double precision default null, p_accuracy numeric default null, p_source text default 'gps')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_trip record;
begin
  select o.id, o.km_start into v_trip from public.driver_open_trip() o where o.id = p_trip;
  if not found then
    raise exception 'This trip is not on its way.' using errcode = 'P0002';
  end if;
  if p_km_end is null then
    raise exception 'Enter the km end.' using errcode = '23502';
  end if;
  if p_km_end < v_trip.km_start then
    raise exception 'The km end (%) cannot be less than the km start (%).', p_km_end, v_trip.km_start using errcode = '23514';
  end if;
  if nullif(trim(coalesce(p_destination, '')), '') is null then
    raise exception 'Enter where you have arrived.' using errcode = '23502';
  end if;
  if length(trim(p_destination)) > 200 then
    raise exception 'The place name is too long (200 characters at most).' using errcode = '22001';
  end if;
  if not public.trip_position_ok(p_lat, p_lng, p_accuracy) then
    raise exception 'The location from the phone is not valid. Press Locate again or type the place.' using errcode = '22023';
  end if;
  update public.km_log_trips set
    km_end = p_km_end,
    destination = trim(p_destination),
    arrival_time = (now() at time zone 'Africa/Dar_es_Salaam')::time(0),
    arrived_at = now(),
    arrival_lat = p_lat, arrival_lng = p_lng, arrival_accuracy_m = round(p_accuracy, 1),
    arrival_source = case when p_source = 'typed' then 'typed' else 'gps' end
  where id = p_trip and km_end is null;
  return p_trip;
end;
$$;
revoke execute on function public.driver_trip_arrive(uuid, numeric, text, double precision, double precision, numeric, text) from public, anon;
grant execute on function public.driver_trip_arrive(uuid, numeric, text, double precision, double precision, numeric, text) to authenticated;

-- Vehicles for a driver: not while their company is blocked (subscription) or the system is in maintenance.
create or replace function public.driver_vehicle_choices()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id,
    'registration', v.registration,
    'make', v.make,
    'model', v.model,
    'odometer_km', v.odometer_km,
    'fuel_tank_capacity_l', v.fuel_tank_capacity_l,
    'target_km_per_l', v.target_km_per_l,
    'yom', v.yom,
    'owner_name', v.owner_name,
    'status', v.status,
    'engine_type', v.engine_type,
    'last_km_end', lt.km_end,
    'last_km_destination', lt.destination,
    'last_fuel_odometer', (select r.current_odometer from public.fuel_requests r
      where r.vehicle_id = v.id and r.deleted_at is null and r.current_odometer is not null
      order by r.request_date desc, r.created_at desc limit 1),
    'last_fuel_filled', coalesce(
      (select i.fuel_issued_l from public.fuel_issues i
        where i.vehicle_id = v.id and i.deleted_at is null
        order by i.issue_date desc, i.created_at desc limit 1),
      (select r.approved_l from public.fuel_requests r
        where r.vehicle_id = v.id and r.deleted_at is null and r.approved_l is not null
        order by r.request_date desc, r.created_at desc limit 1))
  )
  from public.vehicles v
  left join lateral (
    select t.km_end, t.destination from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
    where l.vehicle_id = v.id and l.deleted_at is null and t.deleted_at is null and t.km_end is not null
    order by l.log_date desc, t.km_end desc limit 1
  ) lt on true
  where v.deleted_at is null
    and v.company_id = public.my_company_id()
    and public.my_driver_id() is not null
    and public.company_access_ok(public.my_company_id())
    and not (public.maintenance_on() and not public.is_developer_user(auth.uid()))
  order by v.registration;
$$;
revoke execute on function public.driver_vehicle_choices() from public, anon;
grant execute on function public.driver_vehicle_choices() to authenticated;
