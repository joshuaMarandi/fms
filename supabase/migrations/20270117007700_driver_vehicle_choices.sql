-- Drivers choose a vehicle (KM log, Depart, fuel requests, inspections) without needing Fleet rights.
-- Vehicles and the last km of each are read with the caller's rights elsewhere, so a driver without
-- Fleet view saw no vehicles, and a driver who sees only their own logs got the km start from their
-- own last trip instead of the vehicle's. This gives a driver the company's vehicles with the last km
-- end and destination (from everyone's trips) and the last refuel. Only users linked to a driver.
-- Re-runnable.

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
  order by v.registration;
$$;
revoke execute on function public.driver_vehicle_choices() from public, anon;
grant execute on function public.driver_vehicle_choices() to authenticated;
