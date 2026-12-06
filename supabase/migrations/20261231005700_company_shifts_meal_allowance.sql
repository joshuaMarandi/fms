-- Shifts are the company's own: each company sets how many shifts it works, their names and times
-- (with the rest break) and the meal allowance paid for each. The roster rotation runs through the
-- company's shifts in order, then OFF; timesheet days take one of them.
-- Meal allowance (company setting meal_allowance): 'per_shift' pays each shift's allowance for a day
-- worked on it, 'none' pays nothing, 'typed' leaves it to be typed on each day.

create table if not exists public.company_shifts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  code text not null check (code ~ '^[a-z][a-z0-9_]{0,23}$' and code not in ('off', 'standby', 'leave', 'sick')),
  name text not null check (trim(name) <> ''),
  time_from time not null,
  time_to time not null,
  break_from time,
  break_to time,
  allowance_tzs numeric(14,2) check (allowance_tzs is null or allowance_tzs >= 0),
  sort_order integer not null default 0
);
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'company_shifts' and column_name = 'created_at') then
    alter table public.company_shifts
      add column created_at timestamptz not null default now(),
      add column created_by uuid,
      add column updated_at timestamptz not null default now(),
      add column updated_by uuid,
      add column deleted_at timestamptz;
    create unique index company_shifts_code on public.company_shifts (company_id, code) where deleted_at is null;
    create trigger company_shifts_audit before insert or update on public.company_shifts for each row execute function public.set_audit_fields();
    grant all on public.company_shifts to authenticated, service_role;
  end if;
end $$;
insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('company_shifts', 'settings.company', null, null, false)
on conflict (table_name) do update set resource_key = excluded.resource_key, parent_table = excluded.parent_table, parent_fk = excluded.parent_fk, is_request = excluded.is_request;
select public.apply_standard_rls('company_shifts', 'settings.company');
-- Everyone in the company reads the shifts (timesheets, roster); settings writes them.
drop policy if exists company_shifts_read_all on public.company_shifts;
create policy company_shifts_read_all on public.company_shifts for select to authenticated
  using (company_id = public.my_company_id() or public.is_owner());

-- The shifts each company works today: Day, Noon and Night with the roster times (or the usual ones),
-- and the night allowance (if set) on Noon and Night.
insert into public.company_shifts (company_id, code, name, time_from, time_to, break_from, break_to, allowance_tzs, sort_order)
select c.id, x.code, x.name,
       coalesce(case x.code when 'day' then rs.day_from when 'noon' then rs.noon_from else rs.night_from end, x.f),
       coalesce(case x.code when 'day' then rs.day_to when 'noon' then rs.noon_to else rs.night_to end, x.t),
       x.bf, x.bt,
       case when x.code in ('noon', 'night') then nullif(c.settings ->> 'night_allowance_tzs', '')::numeric end,
       x.n
from public.companies c
left join public.roster_settings rs on rs.company_id = c.id and rs.deleted_at is null
cross join (values ('day', 'Day', time '06:00', time '14:00', time '10:00', time '11:00', 1),
                   ('noon', 'Noon', time '14:00', time '22:00', time '18:00', time '19:00', 2),
                   ('night', 'Night', time '22:00', time '06:00', time '02:00', time '03:00', 3)) as x(code, name, f, t, bf, bt, n)
where not exists (select 1 from public.company_shifts s where s.company_id = c.id);

-- A new company starts with the three usual shifts.
create or replace function public.companies_default_shifts()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.company_shifts (company_id, code, name, time_from, time_to, break_from, break_to, sort_order) values
    (new.id, 'day', 'Day', '06:00', '14:00', '10:00', '11:00', 1),
    (new.id, 'noon', 'Noon', '14:00', '22:00', '18:00', '19:00', 2),
    (new.id, 'night', 'Night', '22:00', '06:00', '02:00', '03:00', 3);
  return null;
end;
$$;
drop trigger if exists companies_default_shifts on public.companies;
create trigger companies_default_shifts after insert on public.companies
  for each row execute function public.companies_default_shifts();

-- Meal allowance: per shift where the night allowance was set, otherwise typed as before.
update public.companies set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('meal_allowance',
  case when nullif(settings ->> 'night_allowance_tzs', '') is not null then 'per_shift' else 'typed' end)
where coalesce(settings ->> 'meal_allowance', '') = '';

create or replace function public.set_company_setting(p_key text, p_value jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_key not in ('jmp_method', 'finance_emails', 'night_allowance_tzs', 'meal_allowance') then
    raise exception 'Unknown setting %', p_key using errcode = '22023';
  end if;
  if not public.has_permission('settings.company', 'edit') then
    raise exception 'You cannot change company settings' using errcode = '42501', hint = 'permission_denied';
  end if;
  if p_key = 'meal_allowance' and (p_value #>> '{}') not in ('per_shift', 'none', 'typed') then
    raise exception 'Choose how the meal allowance is paid' using errcode = '22023';
  end if;
  update public.companies set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object(p_key, p_value) where id = public.my_company_id();
end;
$$;

-- Shifts are checked against the company's (the fixed lists go).
alter table public.timesheet_days drop constraint if exists timesheet_days_shift_check;
alter table public.fleet_rosters drop constraint if exists fleet_rosters_shift_check;
alter table public.roster_members drop constraint if exists roster_members_start_phase_check;
alter table public.roster_members add constraint roster_members_start_phase_check check (start_phase between 0 and 12);

create or replace function public.check_company_shift()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := coalesce(new.company_id, (select company_id from public.timesheets where id = nullif(to_jsonb(new) ->> 'timesheet_id', '')::uuid));
begin
  if new.shift is null or new.deleted_at is not null then return new; end if;
  if tg_table_name = 'fleet_rosters' and new.shift in ('off', 'standby', 'leave', 'sick') then return new; end if;
  if tg_op = 'UPDATE' and new.shift is not distinct from old.shift then return new; end if;
  if not exists (select 1 from public.company_shifts where company_id = v_company and code = new.shift and deleted_at is null) then
    raise exception 'Unknown shift "%"', new.shift using errcode = '23514', hint = 'unknown_shift';
  end if;
  return new;
end;
$$;
drop trigger if exists timesheet_days_company_shift on public.timesheet_days;
create trigger timesheet_days_company_shift before insert or update on public.timesheet_days
  for each row execute function public.check_company_shift();
drop trigger if exists fleet_rosters_company_shift on public.fleet_rosters;
create trigger fleet_rosters_company_shift before insert or update on public.fleet_rosters
  for each row execute function public.check_company_shift();

-- The roster accepts any of the company's shifts for a day.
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
  select id into v_id from public.fleet_rosters
  where member_id = p_member and roster_date = p_date and deleted_at is null
  order by updated_at desc nulls last, created_at desc limit 1;
  delete from public.fleet_rosters where member_id = p_member and roster_date = p_date and deleted_at is null and id is distinct from v_id;
  if p_shift is null then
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

-- The day's meal allowance, as the company pays it.
create or replace function public.timesheet_days_night_allowance()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := coalesce(new.company_id, (select company_id from public.timesheets where id = new.timesheet_id));
  v_mode text;
  v_amount numeric;
begin
  select coalesce(settings ->> 'meal_allowance', 'typed') into v_mode from public.companies where id = v_company;
  if v_mode = 'none' then
    new.allowance_tzs := 0;
  elsif v_mode = 'per_shift' then
    select allowance_tzs into v_amount from public.company_shifts where company_id = v_company and code = new.shift and deleted_at is null;
    new.allowance_tzs := case when new.day_type = 'work' then coalesce(v_amount, 0) else 0 end;
  end if;
  return new;
end;
$$;
