-- Leave settings: leave types, the days each gives and who may take them.
-- (1) Each leave type has its days a year, who it applies to (all, male only, female only) and whether
--     it can still be chosen. Admin and HR keep the list in Settings > Leave settings.
-- (2) Every company starts with: Sick Leave 126 (all), Annual Leave 28 (all), Maternity Leave 84 (female
--     only), Paternity Leave 3 (male only), Compassionate Leave 4 (male only). Leave types a company
--     already had keep their records: the five are matched by name; any other type is removed when
--     nothing uses it, else made inactive (an admin can set its days and make it active again).
-- (3) Users have a gender, kept in step with their driver record. Leave cannot be requested without it.
-- (4) The database checks every leave request that is saved as a draft or sent: the type must be active
--     and allowed for the person's gender, and the days must fit in what is left of that type for the
--     year (days used + days waiting for approval). Approved records are never checked again, so
--     changing a type's days or who it applies to does not touch them.
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- (1) Leave types
-- ---------------------------------------------------------------------------
do $$
declare
  v_new boolean := not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'leave_categories' and column_name = 'days_entitled');
begin
  alter table public.leave_categories
    add column if not exists days_entitled numeric(5,1) not null default 0,
    add column if not exists applies_to text not null default 'all',
    add column if not exists is_active boolean not null default true,
    add column if not exists sort_order integer not null default 0;

  -- One name once per company is now checked without capitals (below), so renaming cannot clash.
  alter table public.leave_categories drop constraint if exists leave_categories_company_id_name_key;

  if v_new then
    perform set_config('fms.leave_first_run', 'on', false);
    -- The five types, from the names companies already had.
    update public.leave_categories set name = 'Annual Leave', days_entitled = 28, applies_to = 'all', counts_against_balance = true, sort_order = 2
    where lower(trim(name)) = 'annual leave';
    update public.leave_categories set name = 'Sick Leave', days_entitled = 126, applies_to = 'all', counts_against_balance = false, sort_order = 1
    where lower(trim(name)) = 'sick leave';
    update public.leave_categories set name = 'Compassionate Leave', days_entitled = 4, applies_to = 'male', counts_against_balance = false, sort_order = 5
    where lower(trim(name)) = 'compassionate leave';
    update public.leave_categories set name = 'Maternity Leave', days_entitled = 84, applies_to = 'female', counts_against_balance = false, sort_order = 3
    where lower(trim(name)) = 'maternity leave';
    update public.leave_categories set name = 'Paternity Leave', days_entitled = 3, applies_to = 'male', counts_against_balance = false, sort_order = 4
    where lower(trim(name)) = 'paternity leave';

    -- Any other type: gone when nothing uses it, else kept on its records but not offered.
    delete from public.leave_categories c
    where lower(name) not in ('annual leave', 'sick leave', 'compassionate leave', 'maternity leave', 'paternity leave')
      and not exists (select 1 from public.leave_requests r where r.category_id = c.id)
      and not exists (select 1 from public.leave_plan_rows r where r.category_id = c.id);
    update public.leave_categories set is_active = false
    where lower(name) not in ('annual leave', 'sick leave', 'compassionate leave', 'maternity leave', 'paternity leave');
  end if;
end $$;

alter table public.leave_categories drop constraint if exists leave_categories_applies_to_check;
alter table public.leave_categories add constraint leave_categories_applies_to_check check (applies_to in ('all', 'male', 'female'));
alter table public.leave_categories drop constraint if exists leave_categories_days_entitled_check;
alter table public.leave_categories add constraint leave_categories_days_entitled_check check (days_entitled >= 0 and days_entitled <= 366);
alter table public.leave_categories drop constraint if exists leave_categories_name_check;
alter table public.leave_categories add constraint leave_categories_name_check check (length(trim(name)) > 0);

-- One name once per company (capitals ignored); a removed type does not hold its name.
create unique index if not exists leave_categories_name_uq on public.leave_categories (company_id, lower(trim(name))) where deleted_at is null;

-- (2) The five types for a company that is missing them.
create or replace function public.leave_type_defaults(p_company uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.leave_categories (company_id, name, days_entitled, applies_to, counts_against_balance, is_active, sort_order)
  select p_company, d.name, d.days, d.applies_to, d.counts, true, d.sort_order
  from (values
    ('Sick Leave', 126::numeric, 'all', false, 1),
    ('Annual Leave', 28::numeric, 'all', true, 2),
    ('Maternity Leave', 84::numeric, 'female', false, 3),
    ('Paternity Leave', 3::numeric, 'male', false, 4),
    ('Compassionate Leave', 4::numeric, 'male', false, 5)
  ) as d(name, days, applies_to, counts, sort_order)
  where not exists (select 1 from public.leave_categories x
    where x.company_id = p_company and lower(trim(x.name)) = lower(d.name) and x.deleted_at is null);
$$;
revoke execute on function public.leave_type_defaults(uuid) from public, anon, authenticated;

-- Only on the first run: an admin who later removes one of the five keeps it removed.
do $$
begin
  if current_setting('fms.leave_first_run', true) = 'on' then
    perform public.leave_type_defaults(c.id) from public.companies c;
    perform set_config('fms.leave_first_run', 'off', false);
  end if;
end $$;

-- A new company gets the five types (instead of the old list).
create or replace function public.company_starter_data()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.wash_prices (company_id, category, price_tzs)
  select new.id, c, 0 from unnest(array['full', 'body', 'interior', 'engine']) c
  on conflict do nothing;
  perform public.leave_type_defaults(new.id);
  insert into public.reminder_settings (company_id, reminder_type, lead_days, lead_km)
  select new.id, t, case when t = 'licence_expiry' then 60 when t = 'next_service' then 0 else 30 end, 500
  from unnest(array['insurance_end', 'inspection_renewal', 'third_party_renewal', 'next_service', 'licence_expiry', 'osha_redo', 'training_refresher']) t
  on conflict do nothing;
  return null;
end;
$$;

-- A type that leave records use cannot be removed (it can be made inactive).
create or replace function public.leave_categories_in_use()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' or (new.deleted_at is not null and old.deleted_at is null))
     and (exists (select 1 from public.leave_requests r where r.category_id = old.id)
       or exists (select 1 from public.leave_plan_rows r where r.category_id = old.id)) then
    raise exception '% has leave records, so it cannot be deleted. Make it inactive instead.', old.name
      using errcode = '23503', hint = 'leave_type_in_use';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists leave_categories_in_use on public.leave_categories;
create trigger leave_categories_in_use before delete or update of deleted_at on public.leave_categories
  for each row execute function public.leave_categories_in_use();

-- ---------------------------------------------------------------------------
-- Settings > Leave settings: Admin and HR
-- ---------------------------------------------------------------------------
insert into public.resources (key, parent_key, name, label_prefix, path, icon, sort_order, has_reminders, is_request) values
  ('settings.leave', 'settings', 'Leave settings', null, '/settings/leave', 'calendar-days', 903, false, false)
on conflict (key) do update set parent_key = excluded.parent_key, name = excluded.name, path = excluded.path, icon = excluded.icon, sort_order = excluded.sort_order;

insert into public.role_grants (role_id, resource_key, actions, scope)
select r.id, 'settings.leave', array['view', 'create', 'edit', 'delete']::public.permission_action[], 'all'
from public.roles r
where not r.is_owner and (r.is_admin or lower(trim(r.name)) in ('hr', 'human resources'))
on conflict (role_id, resource_key) do nothing;

-- Anyone who requests leave sees the types; only Leave settings may change them.
drop policy if exists leave_categories_select on public.leave_categories;
create policy leave_categories_select on public.leave_categories for select to authenticated
  using (deleted_at is null and company_id = public.my_company_id()
    and (public.has_permission('expenses.leave', 'view') or public.has_permission('settings.leave', 'view') or public.has_permission('settings.company', 'view')));
drop policy if exists leave_categories_write on public.leave_categories;
drop policy if exists leave_categories_insert on public.leave_categories;
drop policy if exists leave_categories_update on public.leave_categories;
drop policy if exists leave_categories_delete on public.leave_categories;
create policy leave_categories_insert on public.leave_categories for insert to authenticated
  with check (company_id = public.my_company_id() and public.has_permission('settings.leave', 'create'));
create policy leave_categories_update on public.leave_categories for update to authenticated
  using (company_id = public.my_company_id() and public.has_permission('settings.leave', 'edit'))
  with check (company_id = public.my_company_id() and public.has_permission('settings.leave', 'edit'));
create policy leave_categories_delete on public.leave_categories for delete to authenticated
  using (company_id = public.my_company_id() and public.has_permission('settings.leave', 'delete'));
grant delete on public.leave_categories to authenticated;

-- ---------------------------------------------------------------------------
-- (3) Gender on users, kept in step with their driver record
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists sex public.sex;

update public.profiles p set sex = d.sex
from public.drivers d
where p.sex is null and d.sex is not null and d.deleted_at is null
  and (d.id = p.driver_id or d.profile_id = p.id);

create or replace function public.profiles_sex_to_driver()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sex is not null and new.driver_id is not null then
    update public.drivers set sex = new.sex where id = new.driver_id and sex is distinct from new.sex;
  end if;
  return null;
end;
$$;
drop trigger if exists profiles_sex_to_driver on public.profiles;
create trigger profiles_sex_to_driver after insert or update of sex, driver_id on public.profiles
  for each row execute function public.profiles_sex_to_driver();

create or replace function public.drivers_sex_to_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sex is not null and new.deleted_at is null then
    update public.profiles set sex = new.sex
    where (id = new.profile_id or driver_id = new.id) and sex is distinct from new.sex;
  end if;
  return null;
end;
$$;
drop trigger if exists drivers_sex_to_profile on public.drivers;
create trigger drivers_sex_to_profile after insert or update of sex, profile_id on public.drivers
  for each row execute function public.drivers_sex_to_profile();

-- People may add their own gender once; changing it afterwards is for user admins (Settings > Users).
create or replace function public.profiles_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() = old.id and not public.is_owner() then
    if new.company_id is distinct from old.company_id or new.driver_id is distinct from old.driver_id
       or new.is_active <> old.is_active or new.department is distinct from old.department then
      raise exception 'You cannot change your own company, department, driver link or status' using errcode = '42501';
    end if;
    if old.sex is not null and new.sex is distinct from old.sex and pg_trigger_depth() = 1
       and not public.has_permission('settings.users', 'edit') then
      raise exception 'Your gender is already set. Ask a user administrator to change it.' using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- The gender of the person a leave request is for.
create or replace function public.leave_person_sex(p_employee uuid, p_driver uuid)
returns public.sex language sql stable security definer set search_path = public as $$
  select coalesce(
    (select p.sex from public.profiles p where p.id = p_employee),
    (select d.sex from public.profiles p join public.drivers d on d.id = p.driver_id where p.id = p_employee),
    (select d.sex from public.drivers d where d.id = p_driver and p_employee is null));
$$;
revoke execute on function public.leave_person_sex(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- (4) Days of a leave type for a person and year: total, used (approved) and waiting (sent).
-- Annual Leave (the type that counts against the leave balance) takes the person's leave plan for the
-- year when there is one (days entitled + carried forward); every other type takes its days.
-- ---------------------------------------------------------------------------
create or replace function public.leave_type_days(p_employee uuid, p_driver uuid, p_category uuid, p_year integer, p_exclude uuid default null)
returns table (total_days numeric, used_days numeric, pending_days numeric)
language sql stable security definer set search_path = public as $$
  select
    coalesce(
      case when c.counts_against_balance then (
        select b.entitled_days + b.carried_over_days from public.leave_balances b
        where b.employee_id = p_employee and b.balance_year = p_year and b.deleted_at is null limit 1) end,
      c.days_entitled),
    coalesce((select sum(r.total_days) from public.leave_requests r
      where r.category_id = c.id and r.deleted_at is null and r.status in ('approved', 'completed')
        and r.id is distinct from p_exclude and extract(year from r.date_from)::int = p_year
        and (r.employee_id = p_employee or (p_employee is null and r.driver_id = p_driver))), 0),
    coalesce((select sum(r.total_days) from public.leave_requests r
      where r.category_id = c.id and r.deleted_at is null and r.status = 'submitted'
        and r.id is distinct from p_exclude and extract(year from r.date_from)::int = p_year
        and (r.employee_id = p_employee or (p_employee is null and r.driver_id = p_driver))), 0)
  from public.leave_categories c where c.id = p_category;
$$;
revoke execute on function public.leave_type_days(uuid, uuid, uuid, integer, uuid) from public, anon, authenticated;

alter table public.leave_requests add column if not exists entitled_days numeric(5,1);

create or replace function public.leave_requests_rules()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c record;
  v_sex public.sex;
  v_days numeric;
  d record;
begin
  if new.deleted_at is not null or new.status not in ('draft', 'submitted') then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.category_id is not distinct from old.category_id
     and new.date_from is not distinct from old.date_from and new.date_to is not distinct from old.date_to
     and new.employee_id is not distinct from old.employee_id and new.driver_id is not distinct from old.driver_id then
    return new;
  end if;

  if new.category_id is null then
    raise exception 'Choose the leave type' using errcode = '23514', hint = 'leave_type';
  end if;
  select * into c from public.leave_categories where id = new.category_id and company_id = new.company_id;
  if not found then
    raise exception 'Unknown leave type' using errcode = '23514', hint = 'leave_type';
  end if;
  if c.deleted_at is not null or not c.is_active then
    raise exception '% can no longer be chosen. Choose another leave type.', c.name
      using errcode = '23514', hint = 'leave_type_inactive';
  end if;

  v_sex := public.leave_person_sex(new.employee_id, new.driver_id);
  if v_sex is null then
    raise exception 'The gender of this employee is missing. Complete the profile first, then request leave.'
      using errcode = '23514', hint = 'leave_gender';
  end if;
  if c.applies_to <> 'all' and c.applies_to <> v_sex::text then
    raise exception '% is only for % employees.', c.name, case c.applies_to when 'male' then 'male' else 'female' end
      using errcode = '23514', hint = 'leave_not_eligible';
  end if;

  v_days := new.date_to - new.date_from + 1;
  select * into d from public.leave_type_days(new.employee_id, new.driver_id, new.category_id, extract(year from new.date_from)::int, new.id);
  if v_days > d.total_days - d.used_days - d.pending_days then
    raise exception '% days of % asked, but only % left this year (% days a year, % used, % waiting for approval).',
      v_days, c.name, greatest(d.total_days - d.used_days - d.pending_days, 0), d.total_days, d.used_days, d.pending_days
      using errcode = '23514', hint = 'leave_balance';
  end if;

  -- The days the type gave when the request was made, kept on the record.
  new.entitled_days := d.total_days;
  return new;
end;
$$;

drop trigger if exists leave_requests_balance_guard on public.leave_requests;
drop trigger if exists leave_requests_rules on public.leave_requests;
create trigger leave_requests_rules before insert or update on public.leave_requests
  for each row execute function public.leave_requests_rules();

-- The leave types a person may take, with their days for the year (the leave request form).
-- People see their own; those who see every leave request see everyone in the company.
create or replace function public.leave_usage()
returns table (employee_id uuid, category_id uuid, year integer, total_days numeric, used_days numeric, pending_days numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.my_company_id();
  v_all boolean := public.permission_scope('expenses.leave.requests', 'view') = 'all'
    or public.permission_scope('expenses.leave.requests', 'create') = 'all'
    or public.permission_scope('expenses.leave.requests.hr', 'view') = 'all'
    or public.permission_scope('expenses.leave.requests.hod', 'view') = 'all';
  v_year integer := extract(year from now() at time zone 'Africa/Dar_es_Salaam')::int;
begin
  if v_company is null then return; end if;
  return query
  select p.id, c.id, y.y, d.total_days, d.used_days, d.pending_days
  from public.profiles p
  cross join public.leave_categories c
  cross join generate_series(v_year - 1, v_year + 1) y(y)
  cross join lateral public.leave_type_days(p.id, null, c.id, y.y, null) d
  where p.company_id = v_company and p.is_active and (v_all or p.id = auth.uid())
    and c.company_id = v_company and c.deleted_at is null;
end;
$$;
grant execute on function public.leave_usage() to authenticated;

-- Leave settings: how many leave records use each type (a used type can only be made inactive).
create or replace function public.leave_type_records()
returns table (category_id uuid, records integer)
language sql stable security definer set search_path = public as $$
  select c.id,
    ((select count(*) from public.leave_requests r where r.category_id = c.id)
      + (select count(*) from public.leave_plan_rows r where r.category_id = c.id))::int
  from public.leave_categories c
  where c.company_id = public.my_company_id() and c.deleted_at is null
    and public.has_permission('settings.leave', 'view');
$$;
grant execute on function public.leave_type_records() to authenticated;
