-- KM log for drivers: Depart (Naondoka) and Arrive (Nimefika).
--   * Depart: the driver's location (from the phone's GPS on a map, or typed when that fails), the time
--     and the vehicle's last km (the km start) are taken; the trip is then on its way (no km end yet).
--   * Arrive: the driver enters the km end; the time and the destination (GPS or typed) are taken.
--   * One trip on its way per driver and per vehicle. A trip started by mistake can be cancelled.
-- Recording a KM log with the form (everyone else, and drivers who prefer it) is unchanged: the form
-- still needs every trip's km end and destination. Re-runnable.

-- A trip on its way has no km end or destination yet.
alter table public.km_log_trips alter column km_end drop not null;
alter table public.km_log_trips alter column destination drop not null;
alter table public.km_log_trips
  add column if not exists departed_at timestamptz,
  add column if not exists departure_lat double precision,
  add column if not exists departure_lng double precision,
  add column if not exists departure_accuracy_m numeric(10,1),
  add column if not exists departure_source text,
  add column if not exists arrived_at timestamptz,
  add column if not exists arrival_lat double precision,
  add column if not exists arrival_lng double precision,
  add column if not exists arrival_accuracy_m numeric(10,1),
  add column if not exists arrival_source text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'km_log_trips_arrival_complete') then
    alter table public.km_log_trips add constraint km_log_trips_arrival_complete
      check ((km_end is null) = (destination is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'km_log_trips_location_source') then
    alter table public.km_log_trips add constraint km_log_trips_location_source
      check (coalesce(departure_source, 'gps') in ('gps', 'typed') and coalesce(arrival_source, 'gps') in ('gps', 'typed'));
  end if;
end $$;
create index if not exists km_log_trips_open_idx on public.km_log_trips (km_log_id) where km_end is null and deleted_at is null;

-- The caller's trip on its way (if any), with its vehicle: the trip they started (a vehicle shared on a
-- day has one log, so the trip may be on a log recorded under another driver).
create or replace function public.driver_open_trip()
returns table (id uuid, km_log_id uuid, vehicle_id uuid, registration text, departing_location text, departure_time time,
  departed_at timestamptz, km_start numeric, departure_lat double precision, departure_lng double precision)
language sql stable security definer set search_path = public as $$
  select t.id, t.km_log_id, l.vehicle_id, v.registration, t.departing_location, t.departure_time, t.departed_at, t.km_start, t.departure_lat, t.departure_lng
  from public.km_log_trips t
  join public.km_logs l on l.id = t.km_log_id and l.deleted_at is null
  left join public.vehicles v on v.id = l.vehicle_id
  where t.deleted_at is null and t.km_end is null
    and t.created_by = auth.uid() and auth.uid() is not null
  order by t.departed_at desc nulls last
  limit 1;
$$;
revoke execute on function public.driver_open_trip() from public, anon;
grant execute on function public.driver_open_trip() to authenticated;

-- Depart: a new trip from where the driver is, now, from the vehicle's last km.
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
    p_lat, p_lng, p_accuracy, case when p_source = 'typed' then 'typed' else 'gps' end)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text) from public, anon;
grant execute on function public.driver_trip_depart(uuid, text, double precision, double precision, numeric, text) to authenticated;

-- Arrive: the km end from the driver; the time and destination taken. Only the driver's own trip on its way.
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
  update public.km_log_trips set
    km_end = p_km_end,
    destination = trim(p_destination),
    arrival_time = (now() at time zone 'Africa/Dar_es_Salaam')::time(0),
    arrived_at = now(),
    arrival_lat = p_lat, arrival_lng = p_lng, arrival_accuracy_m = p_accuracy,
    arrival_source = case when p_source = 'typed' then 'typed' else 'gps' end
  where id = p_trip;
  return p_trip;
end;
$$;
revoke execute on function public.driver_trip_arrive(uuid, numeric, text, double precision, double precision, numeric, text) from public, anon;
grant execute on function public.driver_trip_arrive(uuid, numeric, text, double precision, double precision, numeric, text) to authenticated;

-- A trip started by mistake: removed (and the day's log too when it has no other trip).
create or replace function public.driver_trip_cancel(p_trip uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_log uuid;
begin
  select o.km_log_id into v_log from public.driver_open_trip() o where o.id = p_trip;
  if v_log is null then
    raise exception 'This trip is not on its way.' using errcode = 'P0002';
  end if;
  delete from public.km_log_trips where id = p_trip and km_end is null;
  if not exists (select 1 from public.km_log_trips where km_log_id = v_log) then
    delete from public.km_logs where id = v_log;
  end if;
end;
$$;
revoke execute on function public.driver_trip_cancel(uuid) from public, anon;
grant execute on function public.driver_trip_cancel(uuid) to authenticated;
