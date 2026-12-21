-- Travel coordination: the pickup details go to the travellers automatically when a record is saved.
-- An admin turns this on or off (companies.settings.travel_auto_send, on when not set).

create or replace function public.set_company_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_key not in ('jmp_method', 'finance_emails', 'night_allowance_tzs', 'meal_allowance', 'travel_keep_days', 'travel_auto_send') then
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

-- Called by the app right after a travel record and its travellers are saved.
-- Returns when the details were sent, or null when the switch is off or there is no one to send to.
create or replace function public.travel_auto_send(p_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_on boolean;
begin
  select coalesce((c.settings ->> 'travel_auto_send')::boolean, true)
    into v_on
  from public.companies c
  where c.id = public.my_company_id();
  if not coalesce(v_on, false) then
    return null;
  end if;
  begin
    return public.travel_notify(p_id);
  exception when others then
    -- No email or phone yet, or no right to send: the record stays saved and shows "Not sent".
    return null;
  end;
end;
$$;

revoke all on function public.travel_auto_send(uuid) from public, anon;
grant execute on function public.travel_auto_send(uuid) to authenticated;
