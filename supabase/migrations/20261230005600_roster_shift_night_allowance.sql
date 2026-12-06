-- (1) Fleet roster: changing a person's shift for one day (for example Day to Night) is done through
--     one function. Before, changing or removing a day's change needed the edit or delete permission
--     on the roster and the database refused it for those who only record the roster.
-- (2) Timesheet allowance: paid per night worked. A day worked on the Noon or Night shift gets the
--     company's night allowance (Settings, Company); other days get none.

-- ---------------------------------------------------------------------------
-- (1)
-- ---------------------------------------------------------------------------
create or replace function public.roster_set_shift(p_member uuid, p_date date, p_shift text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  m public.roster_members;
  v_id uuid;
begin
  select * into m from public.roster_members where id = p_member and deleted_at is null;
  if m.id is null or (m.company_id is distinct from public.my_company_id() and not public.is_owner()) then
    raise exception 'Roster member not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if not (public.is_owner() or public.has_permission('expenses.admin.roster', 'create') or public.has_permission('expenses.admin.roster', 'edit')) then
    raise exception 'You cannot change the roster' using errcode = '42501', hint = 'permission_denied';
  end if;
  if p_shift is not null and p_shift not in ('day', 'noon', 'night', 'off', 'standby', 'leave', 'sick') then
    raise exception 'Unknown shift %', p_shift using errcode = '22023';
  end if;

  -- One change per person and day: the newest is kept, the others removed.
  select id into v_id from public.fleet_rosters
  where member_id = p_member and roster_date = p_date and deleted_at is null
  order by updated_at desc nulls last, created_at desc limit 1;
  delete from public.fleet_rosters where member_id = p_member and roster_date = p_date and deleted_at is null and id is distinct from v_id;

  if p_shift is null then
    -- Back to the rotation: the day's change is removed.
    delete from public.fleet_rosters where id = v_id;
    return null;
  end if;
  if v_id is null then
    insert into public.fleet_rosters (company_id, member_id, driver_id, roster_date, shift)
    values (m.company_id, m.id, m.driver_id, p_date, p_shift) returning id into v_id;
  else
    update public.fleet_rosters set shift = p_shift, driver_id = m.driver_id where id = v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.roster_set_shift(uuid, date, text) from public, anon;
grant execute on function public.roster_set_shift(uuid, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- (2)
-- ---------------------------------------------------------------------------
create or replace function public.set_company_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_key not in ('jmp_method', 'finance_emails', 'night_allowance_tzs') then
    raise exception 'Unknown setting %', p_key using errcode = '22023';
  end if;
  if not public.has_permission('settings.company', 'edit') then
    raise exception 'You cannot change company settings' using errcode = '42501', hint = 'permission_denied';
  end if;
  if p_key = 'night_allowance_tzs' and p_value <> 'null'::jsonb and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0) then
    raise exception 'The night allowance must be 0 or more' using errcode = '22023';
  end if;
  update public.companies set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object(p_key, p_value) where id = public.my_company_id();
end;
$$;

-- The day's allowance from the rate (when the company has one; otherwise it stays as typed).
create or replace function public.timesheet_days_night_allowance()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_rate numeric;
begin
  select nullif(settings ->> 'night_allowance_tzs', '')::numeric into v_rate from public.companies
  where id = coalesce(new.company_id, (select company_id from public.timesheets where id = new.timesheet_id));
  if v_rate is not null then
    new.allowance_tzs := case when new.day_type = 'work' and new.shift in ('noon', 'night') then v_rate else 0 end;
  end if;
  return new;
end;
$$;
drop trigger if exists timesheet_days_aa_night_allowance on public.timesheet_days;
create trigger timesheet_days_aa_night_allowance before insert or update on public.timesheet_days
  for each row execute function public.timesheet_days_night_allowance();
