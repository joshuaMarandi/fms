-- (1) Vehicle rentals (Fleet database), from the rental calculators:
--     Daily: daily cost = monthly costs / billable days; daily rate = daily cost x (1 + markup) (or typed);
--            standby rate = daily rate x standby factor; charges = rate x days, standby rate x standby days,
--            fuel per day x rental days (0 when fuel is excluded), plus other charges; VAT on the subtotal.
--            Profit (before tax) = rental + standby charges - daily cost x (rental + standby days).
--     KM only: km run x rate per km.
--     Fixed + excess: fixed fee + max(0, km run - included km) x excess rate.
--     Cost-based: km run x (monthly costs / expected km a month x (1 + markup)).
-- (2) Shift handover (Fleet administration), from the Shift Handover Report: personnel on duty, vehicle
--     duty and daily movement, vehicle condition, accidents / incidents / complaints, communication
--     equipment and the handover confirmation.

-- ---------------------------------------------------------------------------
-- (1) Vehicle rentals
-- ---------------------------------------------------------------------------
create table if not exists public.vehicle_rentals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  booking_ref text,
  vehicle_id uuid not null references public.vehicles(id),
  customer text not null,
  date_from date not null,
  date_to date,
  method text not null default 'daily' check (method in ('daily', 'km_only', 'fixed_excess', 'cost_based')),
  fuel_included boolean not null default true,
  -- Monthly costs of the vehicle (TZS)
  cost_depreciation_tzs numeric(14,2) not null default 0,
  cost_insurance_tzs numeric(14,2) not null default 0,
  cost_licence_tzs numeric(14,2) not null default 0,
  cost_maintenance_tzs numeric(14,2) not null default 0,
  cost_tyres_tzs numeric(14,2) not null default 0,
  cost_driver_tzs numeric(14,2) not null default 0,
  cost_admin_tzs numeric(14,2) not null default 0,
  cost_fuel_tzs numeric(14,2) not null default 0,
  cost_other_tzs numeric(14,2) not null default 0,
  monthly_cost_tzs numeric(14,2),
  billable_days numeric(6,2),
  expected_km numeric(12,1),
  markup_pct numeric(6,2) not null default 20,
  -- Daily
  rate_from text not null default 'costs' check (rate_from in ('costs', 'typed')),
  daily_cost_tzs numeric(14,2),
  daily_rate_tzs numeric(14,2),
  rental_days numeric(8,2),
  standby_days numeric(8,2) not null default 0,
  standby_factor numeric(6,3) not null default 0.5,
  standby_rate_tzs numeric(14,2),
  fuel_per_day_tzs numeric(14,2) not null default 0,
  -- Kilometres
  opening_km numeric(12,1),
  closing_km numeric(12,1),
  km_run numeric(12,1),
  rate_per_km_tzs numeric(14,2),
  fixed_fee_tzs numeric(14,2),
  included_km numeric(12,1),
  excess_rate_tzs numeric(14,2),
  billable_km numeric(12,1),
  cost_per_km_tzs numeric(14,2),
  -- Charges
  other_charges_tzs numeric(14,2) not null default 0,
  vat_pct numeric(6,2) not null default 0,
  rental_charge_tzs numeric(14,2),
  standby_charge_tzs numeric(14,2),
  fuel_charge_tzs numeric(14,2),
  subtotal_tzs numeric(14,2),
  vat_tzs numeric(14,2),
  total_tzs numeric(14,2),
  profit_tzs numeric(14,2),
  notes text
);

-- ---------------------------------------------------------------------------
-- (2) Shift handover
-- ---------------------------------------------------------------------------
create table if not exists public.shift_handovers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  handover_date date not null default current_date,
  shift text,
  outgoing_coordinator text not null,
  incoming_coordinator text not null,
  handover_time time,
  location text,
  -- Vehicle condition verification: good, fair, poor or not checked, with remarks / action required.
  cond_general text, cond_general_remarks text,
  cond_tires text, cond_tires_remarks text,
  cond_water text, cond_water_remarks text,
  cond_oil text, cond_oil_remarks text,
  cond_lights text, cond_lights_remarks text,
  cond_brakes text, cond_brakes_remarks text,
  cond_spare text, cond_spare_remarks text,
  cond_clean text, cond_clean_remarks text,
  -- Accidents, incidents and complaints: yes / no with details or action taken.
  q_accident text, q_accident_details text,
  q_incident text, q_incident_details text,
  q_defects text, q_defects_details text,
  q_complaints text, q_complaints_details text,
  q_unresolved text, q_unresolved_details text,
  other_info text,
  outgoing_signature jsonb,
  incoming_signature jsonb,
  remarks text
);

create table if not exists public.shift_handover_personnel (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  handover_id uuid not null references public.shift_handovers(id) on delete cascade,
  driver_id uuid references public.drivers(id),
  person_name text,
  on_duty text check (on_duty is null or on_duty in ('yes', 'no')),
  vehicle_id uuid references public.vehicles(id),
  remarks text
);

create table if not exists public.shift_handover_vehicles (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  handover_id uuid not null references public.shift_handovers(id) on delete cascade,
  vehicle_id uuid not null references public.vehicles(id),
  driver_id uuid references public.drivers(id),
  opening_km numeric(12,1),
  closing_km numeric(12,1),
  total_km numeric(12,1) generated always as (case when closing_km >= opening_km then closing_km - opening_km end) stored,
  fuel_filled text check (fuel_filled is null or fuel_filled in ('yes', 'no')),
  fuel_level text check (fuel_level is null or fuel_level in ('empty', 'quarter', 'half', 'three_quarters', 'full')),
  remarks text
);

create table if not exists public.shift_handover_phones (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  handover_id uuid not null references public.shift_handovers(id) on delete cascade,
  phone_type text not null default 'mobile' check (phone_type in ('mobile', 'satellite', 'radio', 'other')),
  phone_number text,
  status text check (status is null or status in ('working', 'not_working')),
  remarks text
);

-- Audit columns, indexes, grants (once).
do $$
declare
  t text;
begin
  foreach t in array array['vehicle_rentals', 'shift_handovers', 'shift_handover_personnel', 'shift_handover_vehicles', 'shift_handover_phones'] loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'created_at') then
      execute format('alter table public.%I
        add column created_at timestamptz not null default now(),
        add column created_by uuid,
        add column updated_at timestamptz not null default now(),
        add column updated_by uuid,
        add column deleted_at timestamptz', t);
      execute format('create trigger %I before insert or update on public.%I for each row execute function public.set_audit_fields()', t || '_audit', t);
      execute format('grant all on public.%I to authenticated, service_role', t);
    end if;
  end loop;
end $$;
create index if not exists vehicle_rentals_date_idx on public.vehicle_rentals (company_id, date_from desc) where deleted_at is null;
create index if not exists vehicle_rentals_vehicle_idx on public.vehicle_rentals (vehicle_id, date_from desc) where deleted_at is null;
create index if not exists shift_handovers_date_idx on public.shift_handovers (company_id, handover_date desc) where deleted_at is null;
create index if not exists shift_handover_personnel_parent_idx on public.shift_handover_personnel (handover_id) where deleted_at is null;
create index if not exists shift_handover_vehicles_parent_idx on public.shift_handover_vehicles (handover_id) where deleted_at is null;
create index if not exists shift_handover_phones_parent_idx on public.shift_handover_phones (handover_id) where deleted_at is null;

-- Menu: Rentals under Fleet database, Shift handover under Fleet administration. Roles with Fleet
-- database or Fleet administration (and packages with them) have the new pages too.
insert into public.resources (key, parent_key, name, label_prefix, path, icon, sort_order, has_reminders, is_request) values
  ('fleet.rentals', 'fleet', 'Vehicle rentals', null, '/fleet/rentals', null, 15, false, false),
  ('expenses.admin.shift_handover', 'expenses.admin', 'Shift handover', null, '/administration/shift-handover', null, 558, false, false)
on conflict (key) do update set parent_key = excluded.parent_key, name = excluded.name, path = excluded.path, sort_order = excluded.sort_order;

insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('vehicle_rentals', 'fleet.rentals', null, null, false),
  ('shift_handovers', 'expenses.admin.shift_handover', null, null, false),
  ('shift_handover_personnel', 'expenses.admin.shift_handover', 'shift_handovers', 'handover_id', false),
  ('shift_handover_vehicles', 'expenses.admin.shift_handover', 'shift_handovers', 'handover_id', false),
  ('shift_handover_phones', 'expenses.admin.shift_handover', 'shift_handovers', 'handover_id', false)
on conflict (table_name) do update set resource_key = excluded.resource_key, parent_table = excluded.parent_table, parent_fk = excluded.parent_fk, is_request = excluded.is_request;

do $$
declare
  r record;
begin
  for r in select * from (values
    ('vehicle_rentals', 'fleet.rentals'),
    ('shift_handovers', 'expenses.admin.shift_handover'),
    ('shift_handover_personnel', 'expenses.admin.shift_handover'),
    ('shift_handover_vehicles', 'expenses.admin.shift_handover'),
    ('shift_handover_phones', 'expenses.admin.shift_handover')) x(t, res)
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.t) then
      perform public.apply_standard_rls(r.t, r.res);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Rental charges, worked out on every save (the same as the form shows).
-- ---------------------------------------------------------------------------
create or replace function public.vehicle_rentals_charges()
returns trigger language plpgsql set search_path = public as $$
declare
  v_markup numeric;
begin
  -- Blank (or not asked for this method): nothing, or the usual value.
  new.method := coalesce(new.method, 'daily');
  new.rate_from := coalesce(new.rate_from, 'costs');
  new.fuel_included := coalesce(new.fuel_included, false);
  new.cost_depreciation_tzs := coalesce(new.cost_depreciation_tzs, 0);
  new.cost_insurance_tzs := coalesce(new.cost_insurance_tzs, 0);
  new.cost_licence_tzs := coalesce(new.cost_licence_tzs, 0);
  new.cost_maintenance_tzs := coalesce(new.cost_maintenance_tzs, 0);
  new.cost_tyres_tzs := coalesce(new.cost_tyres_tzs, 0);
  new.cost_driver_tzs := coalesce(new.cost_driver_tzs, 0);
  new.cost_admin_tzs := coalesce(new.cost_admin_tzs, 0);
  new.cost_fuel_tzs := coalesce(new.cost_fuel_tzs, 0);
  new.cost_other_tzs := coalesce(new.cost_other_tzs, 0);
  new.markup_pct := coalesce(new.markup_pct, 0);
  new.standby_days := coalesce(new.standby_days, 0);
  new.standby_factor := coalesce(new.standby_factor, 0.5);
  new.fuel_per_day_tzs := coalesce(new.fuel_per_day_tzs, 0);
  new.other_charges_tzs := coalesce(new.other_charges_tzs, 0);
  new.vat_pct := coalesce(new.vat_pct, 0);
  v_markup := 1 + new.markup_pct / 100;
  new.customer := trim(new.customer);
  new.booking_ref := nullif(trim(coalesce(new.booking_ref, '')), '');
  if new.date_to is not null and new.date_to < new.date_from then
    raise exception 'The end date is before the start date.' using errcode = '22023';
  end if;
  if new.opening_km is not null and new.closing_km is not null and new.closing_km < new.opening_km then
    raise exception 'The closing km is below the opening km: check the odometer.' using errcode = '22023';
  end if;

  -- Fuel is a pass-through on daily rentals: it is never part of their monthly costs.
  if new.method = 'daily' then
    new.cost_fuel_tzs := 0;
  end if;
  if not (new.method = 'daily' and new.fuel_included) then
    new.fuel_per_day_tzs := 0;
  end if;
  new.monthly_cost_tzs := new.cost_depreciation_tzs + new.cost_insurance_tzs + new.cost_licence_tzs + new.cost_maintenance_tzs
    + new.cost_tyres_tzs + new.cost_driver_tzs + new.cost_admin_tzs + new.cost_fuel_tzs + new.cost_other_tzs;

  new.daily_cost_tzs := null; new.standby_rate_tzs := null; new.km_run := null; new.billable_km := null; new.cost_per_km_tzs := null;
  new.rental_charge_tzs := 0; new.standby_charge_tzs := 0; new.fuel_charge_tzs := 0; new.profit_tzs := null;

  if new.method = 'daily' then
    new.daily_cost_tzs := case when coalesce(new.billable_days, 0) > 0 then round(new.monthly_cost_tzs / new.billable_days, 2) end;
    if new.rate_from = 'costs' then
      new.daily_rate_tzs := round(coalesce(new.daily_cost_tzs, 0) * v_markup, 2);
    end if;
    new.standby_rate_tzs := round(coalesce(new.daily_rate_tzs, 0) * coalesce(new.standby_factor, 0), 2);
    new.rental_charge_tzs := round(coalesce(new.daily_rate_tzs, 0) * coalesce(new.rental_days, 0), 2);
    new.standby_charge_tzs := round(new.standby_rate_tzs * coalesce(new.standby_days, 0), 2);
    new.fuel_charge_tzs := round(new.fuel_per_day_tzs * coalesce(new.rental_days, 0), 2);
    if new.daily_cost_tzs is not null then
      new.profit_tzs := new.rental_charge_tzs + new.standby_charge_tzs - new.daily_cost_tzs * (coalesce(new.rental_days, 0) + coalesce(new.standby_days, 0));
    end if;
  else
    new.km_run := case when new.opening_km is not null and new.closing_km is not null then new.closing_km - new.opening_km end;
    new.cost_per_km_tzs := case when coalesce(new.expected_km, 0) > 0 and new.monthly_cost_tzs > 0 then round(new.monthly_cost_tzs / new.expected_km, 2) end;
    if new.method = 'cost_based' then
      new.rate_per_km_tzs := round(coalesce(new.cost_per_km_tzs, 0) * v_markup, 2);
    end if;
    new.billable_km := case when new.method = 'fixed_excess' then greatest(coalesce(new.km_run, 0) - coalesce(new.included_km, 0), 0) else coalesce(new.km_run, 0) end;
    new.rental_charge_tzs := round(case new.method
      when 'fixed_excess' then coalesce(new.fixed_fee_tzs, 0) + new.billable_km * coalesce(new.excess_rate_tzs, 0)
      else new.billable_km * coalesce(new.rate_per_km_tzs, 0) end, 2);
    if new.cost_per_km_tzs is not null and new.km_run is not null then
      new.profit_tzs := new.rental_charge_tzs - new.cost_per_km_tzs * new.km_run;
    end if;
  end if;

  new.subtotal_tzs := new.rental_charge_tzs + new.standby_charge_tzs + new.fuel_charge_tzs + coalesce(new.other_charges_tzs, 0);
  new.vat_tzs := round(new.subtotal_tzs * coalesce(new.vat_pct, 0) / 100, 2);
  new.total_tzs := new.subtotal_tzs + new.vat_tzs;
  new.profit_tzs := round(new.profit_tzs, 2);
  return new;
end;
$$;
revoke execute on function public.vehicle_rentals_charges() from public, anon, authenticated;
grant execute on function public.vehicle_rentals_charges() to service_role;
drop trigger if exists vehicle_rentals_charges on public.vehicle_rentals;
create trigger vehicle_rentals_charges before insert or update on public.vehicle_rentals
  for each row execute function public.vehicle_rentals_charges();

-- Shift handover: tidy text; a person on duty is a driver or a typed name.
create or replace function public.shift_handovers_fill()
returns trigger language plpgsql set search_path = public as $$
begin
  new.outgoing_coordinator := trim(new.outgoing_coordinator);
  new.incoming_coordinator := trim(new.incoming_coordinator);
  return new;
end;
$$;
drop trigger if exists shift_handovers_fill on public.shift_handovers;
create trigger shift_handovers_fill before insert or update on public.shift_handovers
  for each row execute function public.shift_handovers_fill();

create or replace function public.shift_handover_personnel_fill()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.driver_id is not null then
    select full_name into new.person_name from public.drivers where id = new.driver_id;
  end if;
  new.person_name := nullif(trim(coalesce(new.person_name, '')), '');
  if new.person_name is null then
    raise exception 'Each person on duty needs a name.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke execute on function public.shift_handover_personnel_fill() from public, anon, authenticated;
grant execute on function public.shift_handover_personnel_fill() to service_role;
drop trigger if exists shift_handover_personnel_fill on public.shift_handover_personnel;
create trigger shift_handover_personnel_fill before insert or update on public.shift_handover_personnel
  for each row execute function public.shift_handover_personnel_fill();

create or replace function public.shift_handover_vehicles_check()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.opening_km is not null and new.closing_km is not null and new.closing_km < new.opening_km then
    raise exception 'Vehicle movement: the closing km is below the opening km.' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists shift_handover_vehicles_check on public.shift_handover_vehicles;
create trigger shift_handover_vehicles_check before insert or update on public.shift_handover_vehicles
  for each row execute function public.shift_handover_vehicles_check();
