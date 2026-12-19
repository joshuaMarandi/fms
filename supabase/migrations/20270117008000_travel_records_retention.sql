-- Travel records retention.
-- An admin sets "keep travel records for N days" (Company settings), or turns the cleanup off.
-- A daily job deletes, for good, departures and arrivals whose travel date is older than that,
-- with their travellers (cascade) and the rows that point at them (attachments, views, driver
-- confirmations). The audit log keeps its entries.
--
-- The setting is companies.settings ->> 'travel_keep_days': a whole number of days (1 to 3650),
-- or missing / null for no cleanup (the default: nothing is deleted until an admin sets it).

create or replace function public.set_company_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_key not in ('jmp_method', 'finance_emails', 'night_allowance_tzs', 'meal_allowance', 'travel_keep_days') then
    raise exception 'Unknown setting %', p_key using errcode = '22023';
  end if;
  if not public.has_permission('settings.company', 'edit') then
    raise exception 'You cannot change company settings' using errcode = '42501', hint = 'permission_denied';
  end if;
  if p_key = 'meal_allowance' and (p_value #>> '{}') not in ('per_shift', 'none', 'typed') then
    raise exception 'Choose how the meal allowance is paid' using errcode = '22023';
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

-- Deletes the travel records past each company's period. Returns how many were deleted.
create or replace function public.purge_old_travel_records()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(m.id), '{}')
    into v_ids
  from public.travel_movements m
  join public.companies c on c.id = m.company_id
  where jsonb_typeof(c.settings -> 'travel_keep_days') = 'number'
    and (c.settings ->> 'travel_keep_days')::int >= 1
    and m.travel_date < current_date - (c.settings ->> 'travel_keep_days')::int;

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  delete from public.attachments where table_name = 'travel_movements' and row_id = any (v_ids);
  delete from public.record_views where table_name = 'travel_movements' and record_id = any (v_ids);
  delete from public.driver_confirmations where table_name = 'travel_movements' and record_id = any (v_ids);
  delete from public.travel_movements where id = any (v_ids);  -- travellers go with them (on delete cascade)
  return cardinality(v_ids);
end;
$$;

revoke all on function public.purge_old_travel_records() from public, anon, authenticated;
grant execute on function public.purge_old_travel_records() to service_role;

-- Every day at 03:45 where pg_cron is installed; the daily notifications cron also runs it.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    begin
      perform cron.unschedule('fms-purge-travel-records');
    exception when others then null;
    end;
    perform cron.schedule('fms-purge-travel-records', '45 3 * * *', $cmd$select public.purge_old_travel_records();$cmd$);
  end if;
end $$;
