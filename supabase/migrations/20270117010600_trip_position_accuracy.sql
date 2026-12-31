-- Depart and arrive need the phone's position within 100 m.
-- Before, a trip could start with no position at all (place typed) or with any accuracy.
-- The check now says what is wrong itself; driver_trip_depart and driver_trip_arrive call it as before.

create or replace function public.trip_position_ok(p_lat double precision, p_lng double precision, p_accuracy numeric)
returns boolean language plpgsql immutable as $$
begin
  if p_lat is null or p_lng is null then
    raise exception 'Your position is missing. Allow location for this site, wait until it is found (within 100 m), then try again.'
      using errcode = '22023';
  end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'The location from the phone is not valid. Press Locate again.' using errcode = '22023';
  end if;
  if p_accuracy is null or p_accuracy < 0 or p_accuracy > 100 then
    raise exception 'Your position is not accurate enough (within % m). Go outside or near a window, wait for GPS within 100 m, then try again.',
      coalesce(round(p_accuracy)::text, 'unknown') using errcode = '22023';
  end if;
  return true;
end;
$$;
