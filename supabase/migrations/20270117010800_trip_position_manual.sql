-- When the phone cannot find the position, the driver sets the place by hand: the pin moved anywhere
-- (or no map) and the place's name typed. Such a trip is saved with source 'typed' and no accuracy.
-- A position from the phone (it comes with its accuracy) must still be within 100 m.

create or replace function public.trip_position_ok(p_lat double precision, p_lng double precision, p_accuracy numeric)
returns boolean language plpgsql immutable as $$
begin
  -- Set by hand with no pin (no map): the typed name is checked by the caller.
  if p_lat is null and p_lng is null then
    return true;
  end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'The location is not valid. Press Locate again, or set the place yourself.' using errcode = '22023';
  end if;
  if p_accuracy is not null and (p_accuracy < 0 or p_accuracy > 100) then
    raise exception 'Your position is not accurate enough (within % m). Go outside and wait for GPS within 100 m, or set the place yourself.',
      round(p_accuracy) using errcode = '22023';
  end if;
  return true;
end;
$$;
