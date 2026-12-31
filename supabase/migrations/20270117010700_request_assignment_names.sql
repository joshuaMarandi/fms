-- The assigned driver and vehicle of a vehicle request, for anyone who may see the request.
-- The request page read them from drivers and vehicles directly, which the requester and most
-- drivers may not read: the assignment then showed n/a although a driver and vehicle were assigned.

create or replace function public.request_assignment(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  q public.vehicle_requests;
  a public.vehicle_assignments;
begin
  select * into q from public.vehicle_requests where id = p_id and deleted_at is null;
  if q.id is null or q.company_id is distinct from public.my_company_id() then
    return null;
  end if;
  select * into a from public.vehicle_assignments
  where vehicle_request_id = p_id and deleted_at is null order by assigned_at desc limit 1;
  if a.id is null then
    return null;
  end if;
  -- Same rule as the trips list: trip request viewers, the requester, the assigned driver.
  if not public.has_permission('daily_use.trip_requests', 'view') and q.created_by is distinct from auth.uid()
     and a.driver_id is distinct from (select driver_id from public.profiles where id = auth.uid()) then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'driver', d.full_name, 'driver_phone', d.phone,
      'vehicle', nullif(trim(concat_ws(' ', v.make, v.model)), '') , 'registration', v.registration)
    from (select 1) x
    left join public.drivers d on d.id = a.driver_id
    left join public.vehicles v on v.id = a.vehicle_id
  );
end;
$$;

revoke all on function public.request_assignment(uuid) from public, anon;
grant execute on function public.request_assignment(uuid) to authenticated;
