-- The vehicle's odometer comes from the km logs only. Daily inspections, fuel requests and fuel issued
-- no longer move it (their own readings stay on their records). A car wash request takes the last km
-- log reading. Fuel requests keep their previous odometer from the last refuel, tyre requests from the
-- last tyre request.

drop trigger if exists daily_inspections_odometer on public.daily_inspections;
drop trigger if exists fuel_requests_odometer on public.fuel_requests;
drop trigger if exists fuel_issues_odometer on public.fuel_issues;

create or replace function public.wash_requests_odometer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.odometer_km is null) or (tg_op = 'UPDATE' and new.vehicle_id is distinct from old.vehicle_id) then
    -- The last km log reading; the vehicle's odometer when it has no km log yet.
    select coalesce(
      (select t.km_end from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
        where l.vehicle_id = new.vehicle_id and l.deleted_at is null and t.deleted_at is null and t.km_end is not null
        order by l.log_date desc, t.km_end desc limit 1),
      (select v.odometer_km from public.vehicles v where v.id = new.vehicle_id))
      into new.odometer_km;
  end if;
  return new;
end;
$$;

-- Vehicles with km logs: their odometer is the last km log reading (readings from inspections and
-- fuel had moved some of them past it).
update public.vehicles v set odometer_km = x.km_end
from (
  select distinct on (l.vehicle_id) l.vehicle_id, t.km_end
  from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
  where l.deleted_at is null and t.deleted_at is null and t.km_end is not null
  order by l.vehicle_id, l.log_date desc, t.km_end desc
) x
where x.vehicle_id = v.id and v.odometer_km is distinct from x.km_end;
