-- =====================================================================================
-- FMS test data: empty ONE company and fill it with a year of test records.
--
-- KEEPS:   companies, users (profiles, roles, role grants), packages, menu entries and the
--          company's setup lists (shifts, wash prices, training courses, service providers,
--          sites, leave categories, reminder settings, message templates, roster settings,
--          fuel prices, service interval rules).
-- DELETES: every record of that company: vehicles, drivers and everything recorded on them,
--          requests, approvals, notifications, the audit log, saved report filters.
-- ADDS:    10 vehicles and 10 drivers, and records from 1 January 2026 to today on every page
--          (at least 5 a month where a page lists records by month).
--
-- HOW TO RUN (after a backup: this cannot be undone)
--   On the server, as root, from the app folder:
--     bash scripts/reset-test-data.sh "Company name"          (shows the company, changes nothing)
--     bash scripts/reset-test-data.sh "Company name" --yes    (does it; a few minutes)
--   Or in the Supabase SQL editor: type the company's name on the line marked  <== COMPANY NAME,
--   paste the whole file and run it (the editor may stop a run this long; then nothing is changed).
--   It runs as one transaction: if anything fails, nothing is changed.
--
-- The company needs an active user with the Admin role: the records are made, sent and
-- approved as that user, through the same database rules as the app. No email or SMS is
-- sent: the messages the approvals queue up are removed before the end.
-- =====================================================================================

begin;
set local statement_timeout = 0;

do $$ begin perform setseed(0.2026); end $$;

create temp table seed_ctx (
  company_name text not null,
  co uuid,
  adm uuid,
  adm_name text,
  d0 date not null default date '2026-01-01',
  d1 date not null default current_date
) on commit drop;

insert into seed_ctx (company_name) values ('Your company name');   -- <== COMPANY NAME

-- ---------------------------------------------------------------------------------------
-- 1. The company, its admin user, and the checks before anything is deleted
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_name text := (select company_name from seed_ctx);
  v_co uuid;
  v_adm uuid;
  v_n integer;
  v_max integer;
begin
  select count(*) into v_n from public.companies where lower(trim(name)) = lower(trim(v_name)) and deleted_at is null;
  if v_n = 0 then
    raise exception 'No company is called "%". Type its name exactly as in Platform > Companies on the COMPANY NAME line.', v_name;
  elsif v_n > 1 then
    raise exception 'More than one company is called "%".', v_name;
  end if;
  select id into v_co from public.companies where lower(trim(name)) = lower(trim(v_name)) and deleted_at is null;

  select p.id into v_adm
  from public.profiles p
  join public.user_roles ur on ur.user_id = p.id
  join public.roles r on r.id = ur.role_id
  where p.company_id = v_co and p.is_active and r.is_admin
  order by ur.is_primary desc, p.created_at
  limit 1;
  if v_adm is null then
    raise exception 'The company "%" has no active user with the Admin role. Give one user that role first.', v_name;
  end if;

  select pk.max_vehicles into v_max from public.companies c join public.packages pk on pk.id = c.package_id where c.id = v_co;
  if v_max is not null and v_max < 10 then
    raise exception 'The company''s package allows only % vehicles; the test data has 10. Move the company to a bigger package first.', v_max;
  end if;
  if public.maintenance_on() then
    raise exception 'The app is in maintenance mode. Turn it off first: approvals are refused while it is on.';
  end if;

  update seed_ctx set co = v_co, adm = v_adm, adm_name = (select full_name from public.profiles where id = v_adm);

  -- Everything below runs as the admin user (who made, sent and approved each record).
  perform set_config('request.jwt.claim.sub', v_adm::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_adm, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;

-- ---------------------------------------------------------------------------------------
-- 2. Delete the company's records (users, companies and setup lists stay)
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_keep text[] := array[
    'companies', 'profiles', 'roles', 'role_grants', 'user_roles', 'resources', 'table_resources',
    'packages', 'package_resources', 'admin_ceilings', 'app_maintenance', 'company_registrations',
    'package_change_requests', 'company_shifts', 'wash_prices', 'training_course_types',
    'service_providers', 'service_interval_rules', 'sites', 'leave_categories', 'reminder_settings',
    'message_templates', 'roster_settings', 'timesheet_hidden_roles', 'fuel_prices', 'rental_companies', 'rental_rate_cards'];
  v_tables text[];
  v_left text[];
  v_err text;
  t text;
  v_pass integer := 0;
begin
  -- Petty cash expenses may be removed with their transactions.
  perform set_config('fms.petty_cash_sync', 'on', true);
  update public.profiles set driver_id = null where company_id = v_co and driver_id is not null;

  select array_agg(c.table_name::text order by c.table_name) into v_tables
  from information_schema.columns c
  join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name and tb.table_type = 'BASE TABLE'
  where c.table_schema = 'public' and c.column_name = 'company_id' and c.table_name <> all (v_keep);

  -- Children before parents: a table still referenced is tried again on the next pass.
  loop
    v_pass := v_pass + 1;
    v_left := '{}';
    foreach t in array v_tables loop
      begin
        execute format('delete from public.%I where company_id = $1', t) using v_co;
      exception when foreign_key_violation then
        v_left := v_left || t;
        v_err := sqlerrm;
      end;
    end loop;
    exit when cardinality(v_left) = 0;
    if v_pass > 20 then
      raise exception 'Could not empty %: %', v_left, v_err;
    end if;
    v_tables := v_left;
  end loop;
  perform set_config('fms.petty_cash_sync', '', true);
end $$;

-- ---------------------------------------------------------------------------------------
-- 3. Helpers (temporary: they go when the session ends)
-- ---------------------------------------------------------------------------------------
-- Not later than now (records dated today get today's earlier hours).
create or replace function pg_temp.past(p_at timestamptz) returns timestamptz
language sql stable as $f$ select least(p_at, now() - interval '5 minutes') $f$;

-- A time on a day, in Tanzania (never in the future).
create or replace function pg_temp.at(p_day date, p_time time) returns timestamptz
language sql stable as $f$ select pg_temp.past((p_day + p_time) at time zone 'Africa/Dar_es_Salaam') $f$;

-- A ticked signature (as the app saves one).
create or replace function pg_temp.sig(p_name text, p_user uuid, p_at timestamptz) returns jsonb
language sql immutable as $f$
  select jsonb_strip_nulls(jsonb_build_object('method', 'tick', 'name', p_name, 'user_id', p_user, 'signed_at', p_at))
$f$;

-- A whole number from a to b.
create or replace function pg_temp.rnd(a integer, b integer) returns integer
language sql volatile as $f$ select a + floor(random() * (b - a + 1))::integer $f$;

-- One item of a list, at random.
create or replace function pg_temp.pick(p_list text[]) returns text
language sql volatile as $f$ select p_list[1 + floor(random() * cardinality(p_list))::integer] $f$;

-- Whether the admin user may approve every step of a module (its package and role allow it).
create or replace function pg_temp.can_approve(variadic p_resources text[]) returns boolean
language sql stable as $f$
  select bool_and(public.permission_scope_for((select adm from seed_ctx), r, 'approve') is not null) from unnest(p_resources) r
$f$;

-- Whether the admin user may decide a request table (all its approval steps).
create or replace function pg_temp.can_decide(p_table text) returns boolean
language sql stable as $f$
  select pg_temp.can_approve(variadic (select array_agg(x) from (
    select resource_key as x from public.table_resources where table_name = p_table
    union select s.resource from public.staged_steps(p_table) s) y))
$f$;

-- Approve a sent request through every approval step (approve_request, as in the app).
create or replace function pg_temp.approve(p_table text, p_id uuid, p_extra jsonb default '{}'::jsonb) returns void
language plpgsql as $f$
declare
  v_status text;
  i integer := 0;
begin
  -- Not in the company's package (or the admin role): left waiting.
  if not pg_temp.can_decide(p_table) then return; end if;
  loop
    execute format('select status::text from public.%I where id = $1', p_table) into v_status using p_id;
    exit when v_status is distinct from 'submitted';
    i := i + 1;
    if i > 6 then raise exception 'Could not approve % %', p_table, p_id; end if;
    perform public.approve_request(p_table, p_id, null, p_extra);
  end loop;
end $f$;

-- Approve the first steps of a staged request, leaving it waiting at its last step.
create or replace function pg_temp.approve_until_last(p_table text, p_id uuid) returns void
language plpgsql as $f$
declare
  v_steps integer := (select count(*) from public.staged_steps(p_table));
  v_step text;
  i integer := 0;
begin
  if not pg_temp.can_decide(p_table) then return; end if;
  loop
    execute format('select coalesce(approval_step, ''approval'') from public.%I where id = $1 and status = ''submitted''', p_table) into v_step using p_id;
    exit when v_step is null or (select ord from public.staged_steps(p_table) s where s.step = v_step) >= v_steps;
    i := i + 1;
    if i > 6 then raise exception 'Could not move % % on', p_table, p_id; end if;
    perform public.approve_request(p_table, p_id, null, '{}'::jsonb);
  end loop;
end $f$;

-- Reject a sent request (reject_request, as in the app).
create or replace function pg_temp.reject(p_table text, p_id uuid, p_reason text) returns void
language plpgsql as $f$
begin
  if not pg_temp.can_decide(p_table) then return; end if;
  perform public.reject_request(p_table, p_id, p_reason);
end $f$;

-- Put a request's sending and decision on the days they happened (the database stamps "now").
create or replace function pg_temp.settle(p_table text, p_id uuid, p_sent_at timestamptz, p_decided_at timestamptz) returns void
language plpgsql as $f$
declare
  -- Both moved back from the future together, keeping the time between them.
  p_decided timestamptz := pg_temp.past(p_decided_at);
  p_sent timestamptz := least(pg_temp.past(p_sent_at), pg_temp.past(p_decided_at) - (p_decided_at - p_sent_at));
begin
  execute format($q$
    update public.%I set
      submitted_at = case when submitted_at is not null then $2 end,
      approved_at = case when approved_at is not null then $3 end,
      approver_signature = case when approver_signature is not null then jsonb_set(approver_signature, '{signed_at}', to_jsonb($3)) end
    where id = $1$q$, p_table) using p_id, p_sent, p_decided;
  update public.approval_events set created_at = case when action in ('submitted', 'resubmitted') then p_sent else p_decided end
  where table_name = p_table and record_id = p_id;
  -- Earlier steps signed earlier: two hours between steps.
  update public.approval_signoffs s set
    created_at = x.at,
    signature = case when s.signature is not null then jsonb_set(s.signature, '{signed_at}', to_jsonb(x.at)) end
  from (
    select id, p_decided - make_interval(hours => 2 * (count(*) over () - row_number() over (order by created_at, id) + 1)::integer) as at
    from public.approval_signoffs where table_name = p_table and record_id = p_id
  ) x
  where s.id = x.id;
  update public.driver_confirmations set created_at = p_sent,
    confirmed_at = case when confirmed_at is not null then p_sent + interval '40 minutes' end,
    signature = case when signature is not null then jsonb_set(signature, '{signed_at}', to_jsonb(p_sent + interval '40 minutes')) end
  where table_name = p_table and record_id = p_id;
end $f$;

-- The driver confirms a request made for them (as with the link in their email or SMS).
create or replace function pg_temp.driver_confirms(p_table text, p_id uuid) returns void
language plpgsql as $f$
begin
  update public.driver_confirmations c set
    confirmed_at = now(),
    signature = pg_temp.sig(d.full_name, d.profile_id, now())
  from public.drivers d
  where c.table_name = p_table and c.record_id = p_id and d.id = c.driver_id and c.confirmed_at is null;
end $f$;

-- ---------------------------------------------------------------------------------------
-- 4. Setup lists the records need (made only when the company has none)
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
begin
  if not exists (select 1 from public.company_shifts where company_id = v_co and deleted_at is null) then
    insert into public.company_shifts (company_id, code, name, time_from, time_to, break_from, break_to, sort_order) values
      (v_co, 'day', 'Day', '06:00', '14:00', '10:00', '11:00', 1),
      (v_co, 'noon', 'Noon', '14:00', '22:00', '18:00', '19:00', 2),
      (v_co, 'night', 'Night', '22:00', '06:00', '02:00', '03:00', 3);
  end if;
  if not exists (select 1 from public.roster_settings where company_id = v_co and deleted_at is null) then
    insert into public.roster_settings (company_id, cycle_start, block_days) values (v_co, date '2025-12-29', 7);
  end if;
  if not exists (select 1 from public.leave_categories where company_id = v_co and deleted_at is null) then
    perform public.leave_type_defaults(v_co);
  end if;
  if not exists (select 1 from public.wash_prices where company_id = v_co and deleted_at is null) then
    insert into public.wash_prices (company_id, category, name, price_tzs, sort_order) values
      (v_co, 'full', 'Full', 20000, 1), (v_co, 'body', 'Body', 10000, 2), (v_co, 'interior', 'Interior', 8000, 3), (v_co, 'engine', 'Engine', 15000, 4);
  end if;
  -- Wash prices all still at 0 (as a new company starts): usual prices, so washes have a cost.
  if not exists (select 1 from public.wash_prices where company_id = v_co and deleted_at is null and price_tzs > 0) then
    update public.wash_prices set price_tzs = case category when 'full' then 20000 when 'body' then 10000 when 'interior' then 8000 when 'engine' then 15000 else 10000 end
    where company_id = v_co and deleted_at is null;
  end if;
  if not exists (select 1 from public.training_course_types where company_id = v_co and deleted_at is null) then
    perform public.training_course_defaults(v_co);
  end if;
  if not exists (select 1 from public.sites where company_id = v_co and deleted_at is null) then
    insert into public.sites (company_id, name, region) values (v_co, 'Dar es Salaam head office', 'Dar es Salaam');
  end if;
  if not exists (select 1 from public.service_providers where company_id = v_co and deleted_at is null and service_type = 'garage') then
    insert into public.service_providers (company_id, name, service_type, phone) values
      (v_co, 'Kibo Motors Workshop', 'garage', '+255754110220'), (v_co, 'Pugu Road Auto Garage', 'garage', '+255713440551');
  end if;
  if not exists (select 1 from public.service_providers where company_id = v_co and deleted_at is null and service_type = 'car_wash') then
    insert into public.service_providers (company_id, name, service_type, phone) values
      (v_co, 'Msasani Car Wash', 'car_wash', '+255765330112'), (v_co, 'Mikocheni Auto Spa', 'car_wash', '+255688771204');
  end if;
  if not exists (select 1 from public.service_providers where company_id = v_co and deleted_at is null and service_type = 'tyres') then
    insert into public.service_providers (company_id, name, service_type, phone) values (v_co, 'Tyre Centre Nyerere Road', 'tyres', '+255744208800');
  end if;
  -- Fuel costs need a price on 1 January 2026 (Tanzania diesel and petrol caps).
  if public.fuel_price_on(v_co, date '2026-01-01', 'diesel') = 0 then
    insert into public.fuel_prices (company_id, engine_type, effective_from, price_per_litre, note) values
      (v_co, 'diesel', date '2026-01-01', 2890, 'Test data'), (v_co, 'diesel', date '2026-04-01', 2935, 'Test data'),
      (v_co, 'diesel', date '2026-07-01', 2980, 'Test data'), (v_co, 'diesel', date '2026-10-01', 2955, 'Test data')
    on conflict do nothing;
  end if;
end $$;

-- The company's shifts in the roster's order, with their times.
create temp table seed_shift on commit drop as
select row_number() over (order by sort_order, time_from)::integer - 1 as ord, code, name, time_from, time_to,
       coalesce(break_from, time_from + interval '4 hours') as break_from, coalesce(break_to, time_from + interval '5 hours') as break_to,
       name || ' ' || to_char(time_from, 'HH24:MI') || ' - ' || to_char(time_to, 'HH24:MI') as label
from public.company_shifts where company_id = (select co from seed_ctx) and deleted_at is null;

create temp table seed_roster on commit drop as
select cycle_start, block_days, (select count(*)::integer + 1 from seed_shift) as pattern_len
from public.roster_settings where company_id = (select co from seed_ctx) and deleted_at is null
order by created_at limit 1;

-- The shift the roster cycle gives a phase on a day: a shift code, or 'off'.
create or replace function pg_temp.cycle_shift(p_phase integer, p_day date) returns text
language sql stable as $f$
  select coalesce((select s.code from seed_shift s where s.ord = i.k), 'off')
  from (
    select (((p_phase + floor((p_day - r.cycle_start)::numeric / r.block_days)::integer) % r.pattern_len) + r.pattern_len) % r.pattern_len as k
    from seed_roster r
  ) i
$f$;

-- ---------------------------------------------------------------------------------------
-- 5. Ten vehicles and ten drivers (driver users of the company are linked first)
-- ---------------------------------------------------------------------------------------
create temp table seed_v (
  i integer primary key, id uuid, registration text, make text, model text, vehicle_type text, yom integer,
  tank numeric, target numeric, day_km integer, odo0 numeric, licence_class text, driver_class text
) on commit drop;

insert into seed_v (i, registration, make, model, vehicle_type, yom, tank, target, day_km, odo0, licence_class, driver_class) values
  (1, 'T 214 DXA', 'Toyota', 'Land Cruiser 79 pickup', 'pickup', 2021, 130, 7.5, 120, 84200, 'C', 'light_vehicle'),
  (2, 'T 563 DYB', 'Toyota', 'Hilux Double Cab', 'pickup', 2022, 80, 10.5, 110, 61450, 'C', 'light_vehicle'),
  (3, 'T 781 DZK', 'Toyota', 'Land Cruiser Prado', 'suv', 2020, 87, 9.0, 95, 97300, 'C', 'light_vehicle'),
  (4, 'T 342 EAB', 'Nissan', 'Patrol', 'suv', 2021, 95, 7.0, 100, 72800, 'C', 'light_vehicle'),
  (5, 'T 905 EBC', 'Toyota', 'Hiace', 'van', 2019, 70, 9.5, 140, 143600, 'D', 'bus'),
  (6, 'T 127 ECF', 'Toyota', 'Coaster', 'bus', 2018, 95, 6.0, 150, 188900, 'D', 'bus'),
  (7, 'T 648 EDG', 'Isuzu', 'FVZ', 'heavy_truck', 2019, 200, 3.8, 210, 215400, 'E', 'hgv'),
  (8, 'T 419 EFH', 'Mitsubishi', 'Fuso Fighter', 'light_truck', 2020, 140, 5.0, 170, 156700, 'E', 'hgv'),
  (9, 'T 836 EGJ', 'Toyota', 'Land Cruiser 76', 'suv', 2022, 130, 7.8, 105, 54900, 'C', 'light_vehicle'),
  (10, 'T 273 EHK', 'Ford', 'Ranger', 'pickup', 2023, 80, 10.0, 115, 32100, 'C', 'light_vehicle');

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_company text := (select name from public.companies where id = (select co from seed_ctx));
  v_site uuid[];
  v record;
begin
  select array_agg(id order by created_at) into v_site from public.sites where company_id = v_co and deleted_at is null;
  for v in select * from seed_v order by i loop
    insert into public.vehicles (company_id, make, model, registration, vehicle_type, engine_type, yom, year_first_use,
      chassis_number, engine_number, site_id, location, odometer_km, fuel_tank_capacity_l, target_km_per_l, owner_name, created_at)
    values (v_co, v.make, v.model, v.registration, v.vehicle_type, 'diesel', v.yom, v.yom,
      upper(left(v.make, 3)) || 'J' || v.yom || lpad((v.i * 73411)::text, 7, '0'), 'ENG-' || lpad((v.i * 51217)::text, 6, '0'),
      v_site[1 + (v.i - 1) % cardinality(v_site)], case when v.i in (7, 8) then 'Kurasini yard' else 'Head office parking' end,
      v.odo0, v.tank, v.target, v_company, pg_temp.at(date '2025-12-15', '09:00'))
    returning id into v.id;
    update seed_v set id = v.id where i = v.i;
  end loop;
end $$;

create temp table seed_d (
  i integer primary key, id uuid, profile_id uuid, full_name text, phone text, email text, sex public.sex,
  date_of_birth date, joining_date date, years_driving integer, licence_number text
) on commit drop;

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_company text := (select name from public.companies where id = (select co from seed_ctx));
  v_names text[] := array['Juma Mwakalinga', 'Baraka Massawe', 'Hamisi Mrisho', 'Emmanuel Kimaro', 'Saidi Mfinanga',
                          'Joseph Mwita', 'Ally Kombo', 'Daudi Mollel', 'Peter Shirima', 'Rehema Mushi'];
  v_users uuid[];
  u record;
  v record;
  v_id uuid;
  v_name text;
begin
  -- Users with the Driver role become the first drivers (their names, phones and emails).
  select array_agg(p.id order by p.full_name) into v_users
  from public.profiles p
  where p.company_id = v_co and p.is_active
    and exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p.id and r.name = 'Driver')
    and not exists (select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = p.id and (r.is_admin or r.is_owner));
  for v in select * from seed_v order by i loop
    select * into u from public.profiles where id = (coalesce(v_users, '{}'::uuid[]))[v.i];
    v_name := coalesce(nullif(trim(u.full_name), ''), v_names[v.i]);
    insert into public.drivers (company_id, profile_id, full_name, phone, email, employer, joining_date, employment_number, job_title,
      department, date_of_birth, sex, years_driving, is_active, driver_categories, vehicle_class, created_at)
    values (v_co, u.id, v_name,
      coalesce(u.phone, '+2557' || lpad((14320517 + v.i * 1137391)::text, 8, '0')),
      coalesce(u.email, lower(replace(v_name, ' ', '.')) || '@example.co.tz'),
      v_company, date '2015-03-02' + (v.i * 211), 'DRV-' || lpad((100 + v.i)::text, 4, '0'), 'Driver', 'Fleet operations',
      -- A driver with a user account takes the user's gender (kept the same on both).
      date '1978-05-14' + (v.i * 977), case when u.id is not null then u.sex when v.i = 10 then 'female' else 'male' end::public.sex, 6 + v.i,
      true, array[v.driver_class] || case when v.vehicle_type in ('pickup', 'suv') then array['four_wd'] else '{}'::text[] end,
      v.driver_class, pg_temp.at(date '2025-12-15', '10:00'))
    returning id into v_id;
    insert into seed_d (i, id, profile_id, full_name, phone, email, sex, date_of_birth, joining_date, years_driving, licence_number)
    select v.i, d.id, d.profile_id, d.full_name, d.phone, d.email, d.sex, d.date_of_birth, d.joining_date, d.years_driving,
           '4000' || lpad((v.i * 382917)::text, 7, '0')
    from public.drivers d where d.id = v_id;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 6. The year, day by day: who works which shift, garage stays, and the km each vehicle runs
-- ---------------------------------------------------------------------------------------
-- Months from January to this month: the first and last day with records.
create temp table seed_month on commit drop as
select m::integer as m, make_date(2026, m, 1) as first_day,
       least((make_date(2026, m, 1) + interval '1 month - 1 day')::date, (select d1 from seed_ctx)) as last_day
from generate_series(1, extract(month from (select d1 from seed_ctx))::integer) m
where (select d1 from seed_ctx) >= date '2026-01-01';

-- A day of the month, kept inside the month and before today.
create or replace function pg_temp.mday(p_m integer, p_day integer) returns date
language sql stable as $f$
  select least(greatest(make_date(2026, p_m, 1) + (p_day - 1), make_date(2026, p_m, 1)), (select last_day from seed_month where m = p_m))
$f$;

-- Roster exceptions: sick, standby and leave days (the cycle gives everybody else their shift).
create temp table seed_exc (i integer, d date, shift text, notes text) on commit drop;
do $$
declare
  m record;
  k integer;
  v_i integer;
  v_d date;
  v_len integer;
begin
  for m in select * from seed_month loop
    v_len := m.last_day - m.first_day + 1;
    for k in 1..6 loop
      for attempt in 1..30 loop
        v_i := pg_temp.rnd(1, 10);
        v_d := m.first_day + pg_temp.rnd(0, v_len - 1);
        exit when pg_temp.cycle_shift(v_i - 1, v_d) <> 'off' and not exists (select 1 from seed_exc where i = v_i and d between v_d - 3 and v_d + 3);
      end loop;
      if k <= 2 then
        insert into seed_exc values (v_i, v_d, 'sick', pg_temp.pick(array['Malaria, hospital sheet given', 'Flu, sent home by the clinic', 'Back pain, rest advised']));
      elsif k <= 4 then
        insert into seed_exc values (v_i, v_d, 'standby', pg_temp.pick(array['Standby for VIP movement', 'Standby: vehicle at the workshop', 'Covering for a sick driver']));
      elsif k = 5 then
        insert into seed_exc select v_i, x::date, 'leave', 'Annual leave' from generate_series(v_d, least(v_d + 2, m.last_day), '1 day') x;
      else
        insert into seed_exc values (v_i, v_d, 'standby', 'Standby at the office');
      end if;
    end loop;
  end loop;
end $$;

-- Garage stays: preventive maintenance every second month for each vehicle (five a month), and
-- six repairs a month.
create temp table seed_garage (id serial, i integer, kind text, date_in date, date_out date) on commit drop;
do $$
declare
  m record;
  v_i integer;
  v_in date;
  v_extra integer;
begin
  for m in select * from seed_month loop
    for v_i in 1..10 loop
      v_in := pg_temp.mday(m.m, 2 + (v_i * 3) % 12);
      if (m.m + v_i) % 2 = 0 then
        insert into seed_garage (i, kind, date_in, date_out)
        values (v_i, 'maintenance', v_in, least(v_in + case when v_i in (6, 7, 8) then 1 else 0 end, (select d1 from seed_ctx)));
      else
        v_in := pg_temp.mday(m.m, pg_temp.rnd(1, 27));
        insert into seed_garage (i, kind, date_in, date_out) values (v_i, 'repairs', v_in, least(v_in + pg_temp.rnd(0, 2), (select d1 from seed_ctx)));
      end if;
    end loop;
    -- One more repair, on a vehicle serviced this month, well apart from its service.
    v_extra := 1 + (m.m % 2);
    select date_in into v_in from seed_garage where i = v_extra and kind = 'maintenance' and date_in >= m.first_day and date_in <= m.last_day;
    v_in := case when v_in + 12 <= m.last_day then v_in + 12 else greatest(v_in - 12, m.first_day) end;
    if v_in is not null and not exists (select 1 from seed_garage where i = v_extra and v_in between date_in - 1 and date_out + 1) then
      insert into seed_garage (i, kind, date_in, date_out) values (v_extra, 'repairs', v_in, least(v_in + 1, (select d1 from seed_ctx)));
    end if;
  end loop;
end $$;

-- Every vehicle, every day: its driver's shift, whether it ran, the km and the odometer.
create temp table seed_day on commit drop as
with base as (
  select v.i, v.id as vehicle_id, d.id as driver_id, x::date as d,
         pg_temp.cycle_shift(v.i - 1, x::date) as cycle,
         (select e.shift from seed_exc e where e.i = v.i and e.d = x::date limit 1) as exc,
         exists (select 1 from seed_garage g where g.i = v.i and x::date between g.date_in and g.date_out) as in_garage,
         v.day_km, v.odo0
  from seed_v v join seed_d d on d.i = v.i
  cross join generate_series((select d0 from seed_ctx), (select d1 from seed_ctx), interval '1 day') x
), km as (
  select b.*, coalesce(b.exc, b.cycle) as shift,
         (b.cycle <> 'off' and b.exc is null and not b.in_garage) as works,
         case when b.cycle <> 'off' and b.exc is null and not b.in_garage
              then round(b.day_km * (0.65 + random() * 0.7)) else 0 end::numeric as km
  from base b
)
select k.i, k.vehicle_id, k.driver_id, k.d, k.shift, k.works, k.in_garage, k.km,
       k.odo0 + coalesce(sum(k.km) over (partition by k.i order by k.d rows between unbounded preceding and 1 preceding), 0) as odo_start,
       k.odo0 + sum(k.km) over (partition by k.i order by k.d) as odo_end
from km k;
create index on seed_day (i, d);

-- ---------------------------------------------------------------------------------------
-- 7. Roster: the drivers in the rotation, and the sick, standby and leave days
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_len integer := (select pattern_len from seed_roster);
begin
  insert into public.roster_members (company_id, team, driver_id, person_name, role, start_phase, sort_order, active, created_at)
  select v_co, 'Team ' || (((d.i - 1) % v_len) + 1), d.id, d.full_name, 'driver', (d.i - 1) % v_len, d.i, true, pg_temp.at(date '2025-12-20', '09:00')
  from seed_d d;
  insert into public.fleet_rosters (company_id, member_id, driver_id, vehicle_id, roster_date, shift, notes, created_at)
  select v_co, rm.id, d.id, v.id, e.d, e.shift, e.notes, pg_temp.at(e.d - 1, '16:00')
  from seed_exc e join seed_d d on d.i = e.i join seed_v v on v.i = e.i
  join public.roster_members rm on rm.driver_id = d.id and rm.company_id = v_co;
end $$;

-- ---------------------------------------------------------------------------------------
-- 8. KM log: each day a vehicle ran, its trips (the odometer follows them)
-- ---------------------------------------------------------------------------------------
create temp table seed_places (n integer, place text) on commit drop;
insert into seed_places values
  (1, 'Head office, Masaki'), (2, 'Kurasini port'), (3, 'JNIA airport'), (4, 'Mikocheni industrial area'),
  (5, 'Ubungo bus terminal'), (6, 'Kariakoo market'), (7, 'Tegeta site'), (8, 'Kigamboni ferry'),
  (9, 'Kibaha warehouse'), (10, 'Chalinze weighbridge'), (11, 'Mbezi Beach site'), (12, 'Bagamoyo road camp'),
  (13, 'Vingunguti depot'), (14, 'Posta, city centre');

do $$
declare
  v_co uuid := (select co from seed_ctx);
  r record;
  v_log uuid;
  v_n integer;
  v_seq integer;
  v_km numeric;
  v_from numeric;
  v_part numeric;
  v_place text;
  v_next text;
  v_t time;
  v_mins integer;
  v_start time;
begin
  for r in
    select sd.*, s.time_from, d.full_name, (select place from seed_places where n = 1 + (sd.i % 3)) as base
    from seed_day sd join seed_shift s on s.code = sd.shift join seed_d d on d.i = sd.i
    where sd.works order by sd.d, sd.i
  loop
    insert into public.km_logs (company_id, vehicle_id, driver_id, log_date, passenger_signature, created_at)
    values (v_co, r.vehicle_id, r.driver_id, r.d, null, pg_temp.at(r.d, r.time_from + interval '7 hours'))
    returning id into v_log;
    v_n := pg_temp.rnd(2, 4);
    v_from := r.odo_start;
    v_place := r.base;
    v_t := r.time_from + make_interval(mins => pg_temp.rnd(20, 50));
    for v_seq in 1..v_n loop
      v_part := case when v_seq = v_n then r.odo_end - v_from else round((r.km / v_n) * (0.7 + random() * 0.6)) end;
      v_part := greatest(least(v_part, r.odo_end - v_from), 0);
      v_next := case when v_seq = v_n then r.base else (select place from seed_places where place <> v_place order by random() limit 1) end;
      v_mins := greatest(15, round(v_part / 38.0 * 60)::integer);
      insert into public.km_log_trips (company_id, km_log_id, seq, departing_location, departure_time, km_start, km_end, destination, arrival_time, created_at)
      values (v_co, v_log, v_seq, v_place, v_t, v_from, v_from + v_part, v_next, v_t + make_interval(mins => v_mins), pg_temp.at(r.d, r.time_from + interval '7 hours'));
      v_from := v_from + v_part;
      v_place := v_next;
      v_t := v_t + make_interval(mins => v_mins + pg_temp.rnd(20, 60));
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 9. Inspections: daily (each day a vehicle runs), weekly, third party; anomalies found
-- ---------------------------------------------------------------------------------------
create temp table seed_anomaly (description text, action text, timing public.anomaly_timing) on commit drop;
insert into seed_anomaly values
  ('Front left tyre worn near the limit', 'Replace the tyre', 'before_next_service'),
  ('Brake light on the right not working', 'Replace the bulb', 'before_next_service'),
  ('Windscreen wiper blades worn', 'Fit new wiper blades', 'at_next_service'),
  ('Small oil leak under the engine', 'Check the sump gasket', 'before_next_service'),
  ('Fire extinguisher pressure low', 'Refill or replace the extinguisher', 'immediately'),
  ('First aid kit missing bandages', 'Restock the first aid kit', 'before_next_service'),
  ('Seat belt of the rear seat does not lock', 'Repair the seat belt', 'immediately'),
  ('Horn weak', 'Check the horn relay', 'at_next_service'),
  ('Side mirror cracked', 'Replace the mirror glass', 'before_next_service'),
  ('Coolant level low', 'Top up and check for leaks', 'immediately');

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  r record;
  a record;
  v_id uuid;
  v_closed date;
begin
  -- Daily: at the start of each shift the vehicle runs.
  for r in
    select sd.*, s.time_from from seed_day sd join seed_shift s on s.code = sd.shift where sd.works order by sd.d, sd.i
  loop
    insert into public.daily_inspections (company_id, vehicle_id, driver_id, inspection_date, mileage_km, remark, frequency, created_at)
    values (v_co, r.vehicle_id, r.driver_id, r.d, r.odo_start, 'safe', 'daily', pg_temp.at(r.d, r.time_from + interval '10 minutes'))
    returning id into v_id;
    if random() < 0.035 then
      select * into a from seed_anomaly order by random() limit 1;
      -- Unsafe items are fixed at once; the rest within days (the last few are still open).
      v_closed := case when a.timing = 'immediately' then r.d else r.d + pg_temp.rnd(1, 12) end;
      insert into public.inspection_anomalies (company_id, daily_inspection_id, vehicle_id, description, action_required, when_to_act,
        status, date_opened, date_closed, action_taken, created_at)
      values (v_co, v_id, r.vehicle_id, a.description, a.action, a.timing,
        case when v_closed <= v_d1 then 'closed' else 'open' end::public.anomaly_status, r.d,
        case when v_closed <= v_d1 then v_closed end, case when v_closed <= v_d1 then 'Done: ' || lower(a.action) end,
        pg_temp.at(r.d, r.time_from + interval '15 minutes'));
    end if;
  end loop;

  -- Weekly: the first day of each week the vehicle runs.
  for r in
    select distinct on (sd.i, date_trunc('week', sd.d)) sd.*, s.time_from
    from seed_day sd join seed_shift s on s.code = sd.shift
    where sd.works order by sd.i, date_trunc('week', sd.d), sd.d
  loop
    insert into public.daily_inspections (company_id, vehicle_id, driver_id, inspection_date, mileage_km, remark, frequency, notes, created_at)
    values (v_co, r.vehicle_id, r.driver_id, r.d, r.odo_start, 'safe', 'weekly',
      pg_temp.pick(array['Tyres, lights, fluids and body checked', 'Weekly check with the coordinator', 'All items checked, vehicle clean']),
      pg_temp.at(r.d, r.time_from + interval '20 minutes'));
  end loop;

  -- Third party: each vehicle every second month, by an outside inspector (five a month).
  for r in
    select sd.*, m.m from seed_month m join seed_v v on (m.m + v.i) % 2 = 1
    join lateral (select * from seed_day x where x.i = v.i and x.d >= m.first_day and x.d <= m.last_day and x.works order by x.d offset 3 limit 1) sd on true
  loop
    insert into public.third_party_inspections (company_id, vehicle_id, driver_id, inspection_date, mileage_km, remark, inspector, notes, created_at)
    values (v_co, r.vehicle_id, r.driver_id, r.d, r.odo_start, 'safe',
      pg_temp.pick(array['SGS Tanzania', 'Bureau Veritas Tanzania', 'Intertek Tanzania']),
      'Periodic roadworthiness inspection', pg_temp.at(r.d, '09:30'))
    returning id into v_id;
    if random() < 0.25 then
      select * into a from seed_anomaly where timing <> 'immediately' order by random() limit 1;
      v_closed := r.d + pg_temp.rnd(2, 14);
      insert into public.inspection_anomalies (company_id, third_party_inspection_id, vehicle_id, description, action_required, when_to_act,
        status, date_opened, date_closed, action_taken, created_at)
      values (v_co, v_id, r.vehicle_id, a.description, a.action, a.timing,
        case when v_closed <= v_d1 then 'closed' else 'open' end::public.anomaly_status, r.d,
        case when v_closed <= v_d1 then v_closed end, case when v_closed <= v_d1 then 'Done: ' || lower(a.action) end,
        pg_temp.at(r.d, '10:00'));
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 10. Fuel: a request when the tank is about a third full, confirmed by the driver, approved;
--     the approval issues the fuel and records the fuel cost
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v record;
  r record;
  v_acc numeric;
  v_l numeric;
  v_id uuid;
  v_sent timestamptz;
  v_price numeric;
  v_prev numeric;
begin
  for v in select * from seed_v order by i loop
    v_acc := 0;
    v_prev := v.odo0;
    for r in select sd.*, s.time_from from seed_day sd join seed_shift s on s.code = sd.shift where sd.i = v.i and sd.works order by sd.d loop
      v_acc := v_acc + r.km;
      continue when v_acc < v.tank * v.target * 0.7;
      v_l := least(round(v_acc / v.target * (1 + random()::numeric * 0.05), 1), v.tank);
      v_sent := pg_temp.past(pg_temp.at(r.d, r.time_from) + interval '7 hours 10 minutes');
      -- The previous reading is the last refuel's (the vehicle's odometer is already at today's).
      insert into public.fuel_requests (company_id, vehicle_id, driver_id, request_date, previous_odometer, current_odometer, fuel_required_l, status, created_at)
      values (v_co, v.id, r.driver_id, r.d, v_prev, r.odo_end, v_l, 'submitted', v_sent)
      returning id into v_id;
      v_acc := 0;
      v_prev := r.odo_end;
      -- The last two days: the driver has confirmed; the approval is still to come.
      perform pg_temp.driver_confirms('fuel_requests', v_id);
      if r.d >= v_d1 - 1 then
        perform pg_temp.settle('fuel_requests', v_id, v_sent, v_sent);
        continue;
      end if;
      perform pg_temp.approve('fuel_requests', v_id);
      perform pg_temp.settle('fuel_requests', v_id, v_sent, v_sent + interval '35 minutes');
      -- Issued the same day, at that day's price.
      v_price := public.fuel_price_on(v_co, r.d, 'diesel');
      update public.fuel_issues set issue_date = r.d, price_per_litre = v_price, created_at = v_sent + interval '1 hour' where fuel_request_id = v_id;
      update public.fuel_expenses e set expense_date = r.d, price_per_litre = v_price, created_at = v_sent + interval '1 hour'
      from public.fuel_issues i where i.fuel_request_id = v_id and e.fuel_issue_id = i.id;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 11. Maintenance and repair: for each garage stay a work order, a job card with the work and
--     spares, the spare parts bought, the garage's invoice (approved by the fleet manager and the
--     HOD) and the purchase order; then each vehicle's service schedule
-- ---------------------------------------------------------------------------------------
create temp table seed_work (kind text, description text, parts jsonb, labour numeric) on commit drop;
insert into seed_work values
  ('maintenance', 'Engine oil and oil filter change', '[{"part":"Engine oil 15W-40 (litres)","quantity":8,"unit_cost_tzs":14500},{"part":"Oil filter","quantity":1,"unit_cost_tzs":38000}]', 0),
  ('maintenance', 'Air filter replacement', '[{"part":"Air filter","quantity":1,"unit_cost_tzs":65000}]', 0),
  ('maintenance', 'Fuel filter replacement', '[{"part":"Fuel filter","quantity":1,"unit_cost_tzs":48000}]', 0),
  ('maintenance', 'Greasing, brake check and general inspection', '[]', 0),
  ('repairs', 'Replace front brake pads', '[{"part":"Brake pads (set)","quantity":1,"unit_cost_tzs":120000}]', 60000),
  ('repairs', 'Replace clutch kit', '[{"part":"Clutch kit","quantity":1,"unit_cost_tzs":680000}]', 250000),
  ('repairs', 'Replace front shock absorbers', '[{"part":"Shock absorber","quantity":2,"unit_cost_tzs":185000}]', 80000),
  ('repairs', 'Repair alternator', '[{"part":"Alternator brushes","quantity":1,"unit_cost_tzs":45000},{"part":"Alternator bearing","quantity":1,"unit_cost_tzs":30000}]', 90000),
  ('repairs', 'Replace battery', '[{"part":"Battery 12V 100Ah","quantity":1,"unit_cost_tzs":320000}]', 20000),
  ('repairs', 'Replace rear wheel bearing', '[{"part":"Wheel bearing","quantity":1,"unit_cost_tzs":95000}]', 70000),
  ('repairs', 'Replace radiator hose and coolant', '[{"part":"Radiator hose","quantity":1,"unit_cost_tzs":55000},{"part":"Coolant (litres)","quantity":4,"unit_cost_tzs":12000}]', 40000),
  ('repairs', 'Replace wiper blades', '[{"part":"Wiper blade","quantity":2,"unit_cost_tzs":25000}]', 10000),
  ('repairs', 'Replace headlamp bulb', '[{"part":"Headlamp bulb H4","quantity":1,"unit_cost_tzs":18000}]', 10000),
  ('repairs', 'Replace tie rod ends', '[{"part":"Tie rod end","quantity":2,"unit_cost_tzs":75000}]', 60000),
  ('repairs', 'Air conditioning regas', '[{"part":"AC gas R134a (kg)","quantity":1,"unit_cost_tzs":90000}]', 60000),
  ('repairs', 'Weld the exhaust pipe', '[]', 45000);

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_garages text[] := (select array_agg(name order by created_at) from public.service_providers where company_id = (select co from seed_ctx) and deleted_at is null and service_type = 'garage');
  g record;
  w record;
  v_km numeric;
  v_job uuid;
  v_wo uuid;
  v_sp uuid;
  v_inv uuid;
  v_garage text;
  v_labour numeric;
  v_parts numeric;
  v_heavy boolean;
  v_sent timestamptz;
  v_n integer := 0;
  p jsonb;
begin
  for g in select * from seed_garage order by date_in, i loop
    v_n := v_n + 1;
    select odo_start into v_km from seed_day where i = g.i and d = g.date_in;
    v_heavy := g.i in (6, 7, 8);
    v_garage := v_garages[1 + (g.i % cardinality(v_garages))];

    -- Work order to the garage (numbered by the database: WO-2026-0001 ...)
    insert into public.maintenance_work_orders (company_id, vehicle_id, order_date, service_provider, created_at)
    values (v_co, (select id from seed_v where i = g.i), g.date_in, v_garage, pg_temp.at(g.date_in, '07:30'))
    returning id into v_wo;

    -- Job card
    insert into public.maintenance_costs (company_id, vehicle_id, cost_date, odometer_km, work_type, service_provider, cost_tzs,
      date_in, date_out, km_in, km_out, created_at)
    values (v_co, (select id from seed_v where i = g.i), g.date_out, v_km, g.kind, v_garage, 0,
      g.date_in, g.date_out, v_km, v_km, pg_temp.at(g.date_out, '16:30'))
    returning id into v_job;

    v_labour := 0;
    for w in
      select * from (
        select * from seed_work where kind = g.kind and g.kind = 'maintenance'
        union all
        (select * from seed_work where kind = 'repairs' and g.kind = 'repairs' order by random() limit pg_temp.rnd(1, 2))
      ) x
    loop
      -- Trucks and buses take more oil and pay more labour.
      p := case when v_heavy and w.description like 'Engine oil%' then jsonb_set(w.parts, '{0,quantity}', '16') else w.parts end;
      insert into public.maintenance_cost_lines (company_id, maintenance_cost_id, description, parts, created_at)
      values (v_co, v_job, w.description, p, pg_temp.at(g.date_out, '16:30'));
      insert into public.maintenance_work_order_lines (company_id, work_order_id, description, created_at)
      values (v_co, v_wo, w.description, pg_temp.at(g.date_in, '07:30'));
      v_labour := v_labour + w.labour;
      if jsonb_array_length(p) > 0 then
        if v_sp is null then
          insert into public.maintenance_spare_parts (company_id, vehicle_id, part_date, created_at)
          values (v_co, (select id from seed_v where i = g.i), g.date_in, pg_temp.at(g.date_in, '11:00'))
          returning id into v_sp;
        end if;
        insert into public.maintenance_spare_part_lines (company_id, spare_part_id, part, quantity, unit_cost_tzs, created_at)
        select v_co, v_sp, e ->> 'part', (e ->> 'quantity')::numeric, (e ->> 'unit_cost_tzs')::numeric, pg_temp.at(g.date_in, '11:00')
        from jsonb_array_elements(p) e;
      end if;
    end loop;
    v_sp := null;
    v_labour := case when g.kind = 'maintenance' then case when v_heavy then 150000 else 90000 end else v_labour * case when v_heavy then 1.4 else 1 end end;
    update public.maintenance_costs set cost_tzs = v_labour where id = v_job returning parts_cost_tzs into v_parts;

    -- The garage's invoice: approved by the fleet manager when sent, then by the HOD.
    v_sent := pg_temp.at(g.date_out, '17:00');
    insert into public.maintenance_invoices (company_id, vehicle_id, invoice_number, invoice_date, service_provider, labour_tzs, parts_tzs, status, created_at)
    values (v_co, (select id from seed_v where i = g.i), 'INV-' || upper(left(regexp_replace(v_garage, '[^A-Za-z]', '', 'g'), 3)) || '-' || lpad((2600 + v_n)::text, 5, '0'),
      g.date_out, v_garage, v_labour, coalesce(v_parts, 0), 'submitted', v_sent)
    returning id into v_inv;
    if g.date_out >= v_d1 - 6 then
      perform pg_temp.settle('maintenance_invoices', v_inv, v_sent, v_sent + interval '10 minutes');
    elsif v_n % 23 = 0 then
      perform pg_temp.reject('maintenance_invoices', v_inv, 'The labour charge is more than the quotation. Send the corrected invoice.');
      perform pg_temp.settle('maintenance_invoices', v_inv, v_sent, v_sent + interval '1 day 2 hours');
    else
      perform pg_temp.approve('maintenance_invoices', v_inv);
      perform pg_temp.settle('maintenance_invoices', v_inv, v_sent, v_sent + interval '1 day 3 hours');
    end if;

    -- Purchase order for the job (numbered by the database: PO-2026-0001 ...)
    insert into public.maintenance_purchase_orders (company_id, vehicle_id, po_date, service_provider, amount_tzs, payment_status, created_at)
    values (v_co, (select id from seed_v where i = g.i), g.date_in, v_garage, v_labour + coalesce(v_parts, 0),
      case when g.date_out < v_d1 - 30 then 'paid' when g.date_out < v_d1 - 10 then 'partly_paid' else 'unpaid' end,
      pg_temp.at(g.date_in, '08:00'));
  end loop;

  -- Service schedule: from each vehicle's last service.
  insert into public.service_schedules (company_id, vehicle_id, last_service_km, last_service_date, interval_km, interval_months, interval_custom, garage, created_at)
  select distinct on (sg.i) v_co, v.id, sd.odo_start, sg.date_out, case when sg.i in (6, 7, 8) then 10000 else 5000 end, 2, true,
         v_garages[1 + (sg.i % cardinality(v_garages))], pg_temp.at(sg.date_out, '17:30')
  from seed_garage sg join seed_v v on v.i = sg.i join seed_day sd on sd.i = sg.i and sd.d = sg.date_in
  where sg.kind = 'maintenance'
  order by sg.i, sg.date_out desc;
end $$;

-- ---------------------------------------------------------------------------------------
-- 12. Tyres, car washes and other expenses
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_wash text[] := (select array_agg(category order by sort_order) from public.wash_prices where company_id = (select co from seed_ctx) and deleted_at is null);
  v_washers text[] := (select array_agg(name order by created_at) from public.service_providers where company_id = (select co from seed_ctx) and deleted_at is null and service_type = 'car_wash');
  m record;
  r record;
  v_id uuid;
  v_sent timestamptz;
  v_qty integer;
  v_cats text[];
  v_n integer := 0;
begin
  for m in select * from seed_month loop
    -- Tyres: six requests a month, on days the vehicle ran.
    for r in
      select sd.*, s.time_from, v.vehicle_type, v.model
      from (select * from seed_v order by random() limit 6) v
      join lateral (select * from seed_day x where x.i = v.i and x.works and x.d between m.first_day and m.last_day order by random() limit 1) sd on true
      join seed_shift s on s.code = sd.shift
    loop
      v_n := v_n + 1;
      v_qty := (array[1, 2, 2, 4])[pg_temp.rnd(1, 4)];
      v_sent := pg_temp.past(pg_temp.at(r.d, r.time_from) + interval '1 hour');
      insert into public.tyre_requests (company_id, vehicle_id, driver_id, request_date, odometer_km, tyre_size, tyre_make, tyre_brand, quantity, unit_cost_tzs, status, created_at)
      values (v_co, r.vehicle_id, r.driver_id, r.d, r.odo_start,
        case r.vehicle_type when 'heavy_truck' then '11R22.5' when 'light_truck' then '9.5R17.5' when 'bus' then '7.50R16' when 'van' then '195R15C'
          else case when r.model like 'Patrol%' then '275/70R18' when r.model like '%79%' or r.model like '%76%' then '7.50R16' when r.model like 'Hilux%' then '265/65R17' else '265/70R16' end end,
        pg_temp.pick(array['Bridgestone', 'Michelin', 'Yokohama', 'Goodyear']),
        pg_temp.pick(array['All terrain', 'Highway terrain', 'Mud terrain']), v_qty,
        case when r.vehicle_type in ('heavy_truck', 'light_truck') then 1150000 when r.vehicle_type = 'bus' then 640000 else 420000 end,
        'submitted', v_sent)
      returning id into v_id;
      if r.d >= v_d1 - 2 then
        perform pg_temp.settle('tyre_requests', v_id, v_sent, v_sent);
      elsif v_n % 13 = 0 then
        perform pg_temp.reject('tyre_requests', v_id, 'The tread is still above the minimum depth. Check again at the next service.');
        perform pg_temp.settle('tyre_requests', v_id, v_sent, v_sent + interval '3 hours');
      else
        perform pg_temp.approve('tyre_requests', v_id);
        perform pg_temp.settle('tyre_requests', v_id, v_sent, v_sent + interval '2 hours');
      end if;
    end loop;

    -- Car wash: every vehicle about twice a month.
    for r in
      select sd.*, s.time_from from seed_v v
      join lateral (select * from seed_day x where x.i = v.i and x.works and x.d between m.first_day and m.last_day order by random() limit 2) sd on true
      join seed_shift s on s.code = sd.shift
      order by sd.d
    loop
      v_n := v_n + 1;
      v_cats := case when random() < 0.45 then array[v_wash[1]] else (select array_agg(c) from (select c from unnest(v_wash) c order by random() limit pg_temp.rnd(1, 2)) x) end;
      v_sent := pg_temp.past(pg_temp.at(r.d, r.time_from) + interval '6 hours');
      insert into public.wash_requests (company_id, vehicle_id, driver_id, request_date, odometer_km, categories, service_provider, status, created_at)
      values (v_co, r.vehicle_id, r.driver_id, r.d, r.odo_end, v_cats, v_washers[1 + (r.i % cardinality(v_washers))], 'submitted', v_sent)
      returning id into v_id;
      if r.d >= v_d1 - 1 then
        perform pg_temp.settle('wash_requests', v_id, v_sent, v_sent);
      elsif v_n % 29 = 0 then
        perform pg_temp.reject('wash_requests', v_id, 'Washed three days ago. Wait for the next one.');
        perform pg_temp.settle('wash_requests', v_id, v_sent, v_sent + interval '40 minutes');
      else
        perform pg_temp.approve('wash_requests', v_id);
        perform pg_temp.settle('wash_requests', v_id, v_sent, v_sent + interval '30 minutes');
      end if;
    end loop;

    -- Other expenses paid directly: six a month.
    insert into public.misc_expenses (company_id, expense_date, vehicle_id, description, quantity, unit, unit_price_tzs, supplier, notes, source, created_at)
    select v_co, x.d, case when e.per_vehicle then (select id from seed_v where i = 1 + abs(hashtext(e.description || x.d::text)) % 10) end, e.description, e.qty, e.unit, e.price, e.supplier, null, 'direct',
           pg_temp.at(x.d, '12:00')
    from (select * from (values
            ('Vehicle tracking subscription', 10, 'vehicles', 25000, 'Cartrack Tanzania', false),
            ('Fire extinguisher refill', 2, 'pcs', 35000, 'Fire Safety Services', true),
            ('First aid kit refill', 1, 'kit', 45000, 'Shelys Pharmacy', true),
            ('Parking fees, port gate', 12, 'days', 2000, 'TPA Kurasini', true),
            ('Reflective triangles', 2, 'pcs', 15000, 'Auto Spares Kariakoo', true),
            ('Toll fee, Kigamboni bridge', 8, 'trips', 3000, 'NSSF Kigamboni Bridge', true),
            ('Vehicle registration card copy', 1, 'pcs', 10000, 'TRA', true),
            ('Car mats', 4, 'pcs', 12000, 'Auto Spares Kariakoo', true)) t(description, qty, unit, price, supplier, per_vehicle)
          order by random() limit 6) e
    cross join lateral (select m.first_day + pg_temp.rnd(0, m.last_day - m.first_day) as d) x;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 13. Vehicle and driver records: inspection status, insurance, documents, remarks; licences,
--     OSHA medicals, driving courses, documents
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v record;
  d record;
  v_last date;
begin
  for v in select * from seed_v order by i loop
    -- Inspection status: the latest internal (weekly) and third-party inspections; renewal a year on.
    select max(sd.d) into v_last from seed_day sd where sd.i = v.i and sd.works and extract(dow from sd.d) = 1;
    insert into public.vehicle_inspections (company_id, vehicle_id, kind, inspection_date, remark, notes, created_at)
    values (v_co, v.id, 'internal', v_last, 'safe', 'Internal fleet inspection', pg_temp.at(v_last, '10:00'));
    select max(inspection_date) into v_last from public.third_party_inspections where vehicle_id = v.id;
    insert into public.vehicle_inspections (company_id, vehicle_id, kind, inspection_date, remark, notes, created_at)
    values (v_co, v.id, 'third_party', v_last, 'safe', 'Annual third-party roadworthiness inspection', pg_temp.at(v_last, '11:00'));

    -- Insurance: a year from a start spread over the year (two expire within the coming month).
    insert into public.vehicle_insurance (company_id, vehicle_id, insurer, policy_number, start_date, premium_tzs, created_at)
    values (v_co, v.id, (array['Jubilee Insurance', 'Britam Insurance', 'Sanlam General', 'Strategis Insurance', 'NIC Insurance'])[1 + v.i % 5],
      'MTR/' || (2025 + (v.i > 2)::integer) || '/' || lpad((40210 + v.i * 37)::text, 6, '0'),
      case when v.i <= 2 then v_d1 - 350 + v.i * 5 else make_date(2026, 1 + (v.i % 11), 1 + (v.i * 3) % 27) end,
      case when v.vehicle_type in ('heavy_truck', 'light_truck', 'bus') then 4200000 else 2650000 end + v.i * 35000,
      pg_temp.at(date '2026-01-02', '09:00'));

    -- Documents: road licence (to 31 December), registration card, and the LATRA licence of the van and bus.
    insert into public.vehicle_documents (company_id, vehicle_id, name, document_number, issue_date, expiry_date, notes, created_at)
    values
      (v_co, v.id, 'Road licence', 'RL-' || lpad((88120 + v.i)::text, 7, '0'), date '2026-01-05', date '2026-12-31', null, pg_temp.at(date '2026-01-05', '10:00')),
      (v_co, v.id, 'Registration card', 'RC-' || replace(v.registration, ' ', ''), make_date(v.yom, 3, 1), null, 'Original kept at the head office', pg_temp.at(date '2026-01-05', '10:05')),
      (v_co, v.id, 'Fire extinguisher certificate', 'FX-' || lpad((5120 + v.i)::text, 5, '0'), date '2026-02-10', date '2027-02-09', null, pg_temp.at(date '2026-02-10', '10:00'));
    if v.vehicle_type in ('van', 'bus') then
      insert into public.vehicle_documents (company_id, vehicle_id, name, document_number, issue_date, expiry_date, created_at)
      values (v_co, v.id, 'LATRA licence', 'LATRA-' || lpad((330040 + v.i)::text, 8, '0'), date '2026-03-01', date '2027-02-28', pg_temp.at(date '2026-03-01', '10:00'));
    end if;

    insert into public.vehicle_remarks (company_id, vehicle_id, body, created_at)
    values
      (v_co, v.id, (array['Spare key kept in the control room key box.', 'Tracking unit fitted and working.', 'New seat covers fitted in February.',
        'Speed limiter set at 80 km/h.', 'Body scratch on the rear left door, reported in March.'])[1 + v.i % 5], pg_temp.at(date '2026-02-01' + v.i * 9, '15:00')),
      (v_co, v.id, (array['Due for full detailing at the next service.', 'Driver reports a rattle from the dashboard.', 'Fuel card replaced.',
        'Reflective tape renewed.', 'Jack and wheel spanner checked.'])[1 + (v.i * 2) % 5], pg_temp.at(date '2026-07-01' + v.i * 11, '15:00'));
  end loop;

  for d in select sd.*, vv.licence_class, vv.driver_class from seed_d sd join seed_v vv on vv.i = sd.i order by sd.i loop
    -- Licence: five years; two expire within the reminder window.
    insert into public.driver_licences (company_id, driver_id, licence_number, licence_class, date_issued, expiry_date, created_at)
    values (v_co, d.id, d.licence_number, case d.licence_class when 'E' then 'C, D, E' when 'D' then 'C, D' else 'B, C' end,
      case when d.i in (3, 8) then v_d1 + 40 - interval '5 years' else make_date(2023 + d.i % 3, 1 + d.i, 10) end,
      case when d.i in (3, 8) then v_d1 + 40 else (make_date(2023 + d.i % 3, 1 + d.i, 10) + interval '5 years' - interval '1 day')::date end,
      pg_temp.at(date '2026-01-03', '09:00'));
    -- OSHA medical: once a year.
    insert into public.driver_osha (company_id, driver_id, date_conducted, redo_date, result, created_at)
    values (v_co, d.id, make_date(2026, 1 + d.i, 12), make_date(2027, 1 + d.i, 11), 'Fit for driving duties', pg_temp.at(make_date(2026, 1 + d.i, 12), '11:00'));
    -- Professional driving course (NIT or VETA).
    insert into public.driver_courses (company_id, driver_id, courses, provider, date_completed, created_at)
    values (v_co, d.id,
      case d.driver_class when 'bus' then array['psv'] when 'hgv' then array['hgv'] else array[(array['advanced_vip2', 'senior_vip1'])[1 + d.i % 2]] end,
      case when d.i % 2 = 0 then 'nit' else 'veta' end, make_date(2014 + d.i % 6, 4 + d.i % 6, 15), pg_temp.at(date '2026-01-03', '09:30'));
    -- Documents with their own expiry.
    insert into public.driver_documents (company_id, driver_id, name, document_number, issue_date, expiry_date, notes, created_at)
    values
      (v_co, d.id, 'Police clearance certificate', 'PCC-' || lpad((70310 + d.i * 13)::text, 6, '0'), make_date(2026, 1 + d.i % 6, 20),
        (make_date(2026, 1 + d.i % 6, 20) + interval '1 year')::date, null, pg_temp.at(make_date(2026, 1 + d.i % 6, 20), '09:00')),
      (v_co, d.id, 'National ID (NIDA)', '1985' || lpad((d.i * 734121)::text, 16, '0'), make_date(2019, 6, 1), null, 'Copy on file', pg_temp.at(date '2026-01-03', '09:40'));
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 14. Trip requests (short and long, the long ones with their journey management plan) and the
--     outstation allowance of each long trip
-- ---------------------------------------------------------------------------------------
create temp table seed_users on commit drop as
select row_number() over (order by p.full_name)::integer as n, p.id, p.full_name, p.job_title, p.phone
from public.profiles p where p.company_id = (select co from seed_ctx) and p.is_active;

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_users integer := (select count(*) from seed_users);
  m record;
  r record;
  u record;
  k integer;
  v_day date;
  v_id uuid;
  v_out uuid;
  v_sent timestamptz;
  v_from time;
  v_dest text;
  v_days integer;
  v_n integer := 0;
begin
  for m in select * from seed_month loop
    -- Short trips: ten a month.
    for k in 1..10 loop
      v_n := v_n + 1;
      select * into u from seed_users where n = 1 + (v_n % v_users);
      v_day := m.first_day + pg_temp.rnd(0, m.last_day - m.first_day);
      select sd.* into r from seed_day sd where sd.d = v_day and sd.works order by random() limit 1;
      continue when r.i is null;
      v_from := make_time(pg_temp.rnd(8, 14), (array[0, 30])[pg_temp.rnd(1, 2)], 0);
      v_dest := (select place from seed_places order by random() limit 1);
      v_sent := pg_temp.at(v_day - 1, '15:30');
      insert into public.vehicle_requests (company_id, requester_id, requester_name, requester_phone, requested_at, trip_type, date_needed,
        time_from, time_to, purpose_type, purpose, departure_time, duration_hours, occupants, destination, confirmation, status, created_at)
      values (v_co, u.id, u.full_name, u.phone, v_sent, 'short', v_day, v_from, v_from + interval '3 hours',
        case when k = 7 then 'personal' else 'official' end,
        pg_temp.pick(array['Meeting with the client', 'Bank deposit and collections', 'Site visit', 'Pick up spare parts',
                           'Deliver documents to TRA', 'Staff medical check-up', 'Collect visitors from the hotel']),
        v_from, 3, pg_temp.rnd(1, 4), v_dest, pg_temp.sig(u.full_name, u.id, v_sent), 'submitted', v_sent)
      returning id into v_id;
      if v_day >= v_d1 - 1 then
        perform pg_temp.settle('vehicle_requests', v_id, v_sent, v_sent);
      elsif v_n % 17 = 0 then
        perform pg_temp.reject('vehicle_requests', v_id, 'No vehicle free at that time. Please book for the afternoon.');
        perform pg_temp.settle('vehicle_requests', v_id, v_sent, v_sent + interval '1 hour');
      else
        perform pg_temp.approve('vehicle_requests', v_id, jsonb_build_object('driver_id', r.driver_id, 'vehicle_id', r.vehicle_id));
        perform pg_temp.settle('vehicle_requests', v_id, v_sent, v_sent + interval '45 minutes');
        update public.vehicle_assignments set assigned_at = v_sent + interval '45 minutes', created_at = v_sent + interval '45 minutes',
          approver_signature = pg_temp.sig((select adm_name from seed_ctx), (select adm from seed_ctx), v_sent + interval '45 minutes')
        where vehicle_request_id = v_id;
      end if;
    end loop;

    -- Long trips upcountry: five a month, each with the HSE sign-off of its journey plan, and the
    -- driver's outstation allowance.
    for k in 1..5 loop
      v_n := v_n + 1;
      select * into u from seed_users where n = 1 + (v_n % v_users);
      v_day := m.first_day + pg_temp.rnd(0, greatest(m.last_day - m.first_day - 2, 0));
      select sd.* into r from seed_day sd where sd.d = v_day and sd.works and sd.i in (1, 2, 3, 4, 9, 10) order by random() limit 1;
      continue when r.i is null;
      v_days := pg_temp.rnd(2, 5);
      v_dest := pg_temp.pick(array['Arusha', 'Dodoma', 'Morogoro', 'Tanga', 'Iringa', 'Mbeya', 'Mwanza', 'Moshi']);
      v_sent := pg_temp.at(v_day - 3, '10:00');
      insert into public.vehicle_requests (company_id, requester_id, requester_name, requester_phone, requested_at, trip_type, date_needed, date_to,
        time_from, time_to, purpose_type, purpose, departure_time, duration_hours, occupants, destination, confirmation, status, jmp_method, created_at)
      values (v_co, u.id, u.full_name, u.phone, v_sent, 'long', v_day, v_day + v_days, '06:00', '18:00', 'official',
        pg_temp.pick(array['Regional office audit', 'Project site supervision', 'Training workshop', 'Client meeting and site survey']) || ' in ' || v_dest,
        '06:00', v_days * 10, pg_temp.rnd(2, 4), v_dest, pg_temp.sig(u.full_name, u.id, v_sent), 'submitted', 'automatic', v_sent)
      returning id into v_id;
      if v_day >= v_d1 - 1 then
        perform pg_temp.settle('vehicle_requests', v_id, v_sent, v_sent);
        continue;
      end if;
      perform pg_temp.approve('vehicle_requests', v_id, jsonb_build_object('driver_id', r.driver_id, 'vehicle_id', r.vehicle_id));
      continue when (select status from public.vehicle_requests where id = v_id) <> 'approved';
      perform public.sign_jmp(v_id, 'hse_manager', 'approved', null, null);
      perform pg_temp.settle('vehicle_requests', v_id, v_sent, v_sent + interval '2 hours');
      update public.vehicle_assignments set assigned_at = v_sent + interval '2 hours', created_at = v_sent + interval '2 hours',
        approver_signature = pg_temp.sig((select adm_name from seed_ctx), (select adm from seed_ctx), v_sent + interval '2 hours')
      where vehicle_request_id = v_id;
      update public.jmp_reviews set signed_at = v_sent + interval '5 hours', created_at = v_sent + interval '2 hours',
        signature = jsonb_set(signature, '{signed_at}', to_jsonb(v_sent + interval '5 hours'))
      where vehicle_request_id = v_id;

      -- Outstation allowance for the driver: approved by the fleet manager, verified by the HOD, paid by finance.
      continue when not pg_temp.can_decide('outstation_requests');
      insert into public.outstation_requests (company_id, date_from, date_to, return_date, description, driver_id, vehicle_id, location,
        total_days, dsa_tzs, confirmation, status, created_at)
      values (v_co, v_day, v_day + v_days, v_day + v_days, 'Driver on the ' || lower(split_part((select purpose from public.vehicle_requests where id = v_id), ' in ', 1)) || ' trip',
        r.driver_id, r.vehicle_id, v_dest, v_days + 1, case when v_dest in ('Arusha', 'Mwanza', 'Mbeya') then 80000 else 60000 end,
        pg_temp.sig((select full_name from seed_d where id = r.driver_id), (select profile_id from seed_d where id = r.driver_id), v_sent + interval '3 hours'),
        'draft', v_sent + interval '3 hours')
      returning id into v_out;
      insert into public.outstation_expense_items (company_id, outstation_request_id, seq, description, quantity, unit, unit_price_tzs, created_at)
      values
        (v_co, v_out, 1, 'Parking and toll fees', v_days + 1, 'days', 5000, v_sent + interval '3 hours'),
        (v_co, v_out, 2, 'Vehicle wash after the trip', 1, 'wash', 20000, v_sent + interval '3 hours');
      perform public.submit_request('outstation_requests', v_out);
      if v_day + v_days >= v_d1 - 3 then
        perform pg_temp.settle('outstation_requests', v_out, v_sent + interval '3 hours', v_sent + interval '4 hours');
      else
        perform pg_temp.approve('outstation_requests', v_out);
        perform pg_temp.settle('outstation_requests', v_out, v_sent + interval '3 hours', v_sent + interval '1 day');
        update public.outstation_requests set amount_paid_tzs = total_cost_tzs where id = v_out;
        update public.finance_links set created_at = v_sent + interval '1 day', used_at = v_sent + interval '1 day 4 hours',
          given_by = 'Finance office', amount_given = (select total_cost_tzs from public.outstation_requests where id = v_out)
        where table_name = 'outstation_requests' and record_id = v_out;
      end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 14b. Vehicle chat: six short trips a month were requested in the chat (a message, then the
--      request card); their approval or rejection and the vehicle given show in the group
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_adm uuid := (select adm from seed_ctx);
  q record;
  v_g uuid;
  v_id uuid;
  v_at timestamptz;
  a record;
begin
  insert into public.chat_groups (company_id, department)
  select distinct v_co, nullif(trim(p.department), '') from public.profiles p where p.company_id = v_co and p.is_active
  on conflict do nothing;

  for q in
    select x.* from (
      select r.*, p.department,
             row_number() over (partition by date_trunc('month', r.date_needed) order by r.requested_at) as rn
      from public.vehicle_requests r join public.profiles p on p.id = r.requester_id
      where r.company_id = v_co and r.trip_type = 'short' and r.deleted_at is null
    ) x where x.rn <= 6
    order by x.requested_at
  loop
    select id into v_g from public.chat_groups where company_id = v_co and coalesce(department, '') = coalesce(nullif(trim(q.department), ''), '');
    continue when v_g is null;

    insert into public.chat_messages (group_id, author_id, kind, body)
    values (v_g, q.requester_id, 'text', 'Good afternoon, I need a vehicle on ' || to_char(q.date_needed, 'Dy DD Mon') || ' from '
      || to_char(q.time_from, 'HH24:MI') || ' to ' || q.destination || '. Request below.')
    returning id into v_id;
    update public.chat_messages set created_at = q.requested_at where id = v_id;

    insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
    values (v_g, q.requester_id, 'request', coalesce(q.purpose, ''), q.id, jsonb_build_object(
      'status', q.status, 'requester_name', q.requester_name, 'trip_type', q.trip_type, 'destination', q.destination,
      'date_needed', q.date_needed, 'date_to', q.date_to, 'time_from', q.time_from, 'time_to', q.time_to,
      'occupants', q.occupants, 'purpose_type', q.purpose_type))
    returning id into v_id;
    update public.chat_messages set created_at = q.requested_at + interval '1 minute' where id = v_id;

    continue when q.status not in ('approved', 'rejected');
    v_at := coalesce(q.approved_at, q.updated_at, q.requested_at + interval '1 hour');
    insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
    values (v_g, coalesce(q.approved_by, v_adm), 'status', coalesce(case when q.status = 'rejected' then q.rejection_reason end, ''), q.id,
      jsonb_build_object('status', q.status, 'destination', q.destination, 'requester_name', q.requester_name))
    returning id into v_id;
    update public.chat_messages set created_at = v_at where id = v_id;

    select v.registration, d.full_name, d.phone into a
    from public.vehicle_assignments va
    left join public.vehicles v on v.id = va.vehicle_id
    left join public.drivers d on d.id = va.driver_id
    where va.vehicle_request_id = q.id and va.deleted_at is null;
    continue when not found;
    insert into public.chat_messages (group_id, author_id, kind, body, vehicle_request_id, meta)
    values (v_g, coalesce(q.approved_by, v_adm), 'status', '', q.id, jsonb_build_object('status', 'assigned', 'vehicle', a.registration,
      'driver', a.full_name, 'driver_phone', a.phone, 'destination', q.destination, 'requester_name', q.requester_name))
    returning id into v_id;
    update public.chat_messages set created_at = v_at + interval '1 second' where id = v_id;
  end loop;

  -- The old messages are read: the groups open with nothing unread.
  insert into public.chat_reads (group_id, user_id, read_at)
  select g.id, m, now() from public.chat_groups g cross join lateral public.chat_member_ids(g.id) m where g.company_id = v_co
  on conflict (group_id, user_id) do update set read_at = excluded.read_at;
end $$;

-- ---------------------------------------------------------------------------------------
-- 15. Trainings: courses completed (five a month: first what each driver's class must have), the
--     training plan, and toolbox talks (five a month) with attendance
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  r record;
  v_id uuid;
  v_k integer := 0;
  v_m integer;
  v_day date;
  v_trainer text;
begin
  -- Every course each driver needs (M) or should do (A) for their class, first courses first.
  for r in
    select x.*, row_number() over (order by x.priority, x.sort_order, x.i) as q
    from (
      select d.i, d.id as driver_id, t.code, t.name, t.sort_order, t.validity_months,
             case (case v.driver_class when 'bus' then t.need_bus when 'hgv' then t.need_hgv when 'tanker' then t.need_tanker else t.need_light_vehicle end)
               when 'M' then 1 when 'A' then 2 when 'B' then 2 else 3 end as priority
      from seed_d d join seed_v v on v.i = d.i
      join public.training_course_types t on t.company_id = v_co and t.deleted_at is null
        and (case v.driver_class when 'bus' then t.need_bus when 'hgv' then t.need_hgv when 'tanker' then t.need_tanker else t.need_light_vehicle end) in ('M', 'A', 'B', 'O')
    ) x
    order by q
  loop
    v_m := 1 + (r.q - 1) / 5;
    exit when v_m > (select max(sm.m) from seed_month sm);
    -- A day the driver works that month.
    select sd.d into v_day from seed_day sd join seed_month mm on mm.m = v_m
    where sd.i = r.i and sd.d between mm.first_day and mm.last_day and sd.shift <> 'off' order by random() limit 1;
    continue when v_day is null;
    v_trainer := case when r.code like 'first_aid%' then 'Tanzania Red Cross Society' when r.code like 'hse%' then 'Company HSE team'
                      when r.code like 'defensive%' then 'NIT Dar es Salaam' else pg_temp.pick(array['NIT Dar es Salaam', 'VETA Chang''ombe', 'Company HSE team']) end;
    -- Planned beforehand, then done.
    insert into public.training_plans (company_id, driver_id, course, planned_date, notes, created_at)
    values (v_co, r.driver_id, r.code, v_day, 'Booked with ' || v_trainer, pg_temp.at(v_day - 20, '09:00'));
    insert into public.mandatory_trainings (company_id, driver_id, trainer, created_at)
    values (v_co, r.driver_id, v_trainer, pg_temp.at(v_day, '16:00'))
    returning id into v_id;
    insert into public.mandatory_training_courses (company_id, training_id, course, trainer, date_completed, created_at)
    values (v_co, v_id, r.code, v_trainer, v_day, pg_temp.at(v_day, '16:00'));
  end loop;

  -- Planned for the coming months: the refreshers falling due (five or more).
  insert into public.training_plans (company_id, driver_id, course, planned_date, notes, created_at)
  select v_co, mt.driver_id, c.course, c.refresher_date - 7, 'Refresher', pg_temp.at(v_d1 - 3, '10:00')
  from public.mandatory_training_courses c join public.mandatory_trainings mt on mt.id = c.training_id
  where c.company_id = v_co and c.refresher_date between v_d1 and v_d1 + 75
  order by c.refresher_date limit 8;
end $$;

create temp table seed_topics (n integer, title text, subtopics text) on commit drop;
insert into seed_topics values
  (1, 'Defensive driving', E'Keeping a safe following distance\nOvertaking only where it is safe\nDriving in heavy rain'),
  (2, 'Fatigue management', E'Rest breaks every two hours\nSigns of tiredness\nNight driving rules'),
  (3, 'Pre-trip inspection', E'Tyres and wheel nuts\nLights and indicators\nFluids and leaks'),
  (4, 'Speed limits and the tracking system', E'Company speed limits\nOverspeed alerts\nHarsh braking reports'),
  (5, 'Fire extinguisher use', E'Types of extinguisher\nThe PASS method'),
  (6, 'Loading and securing cargo', E'Axle weight limits\nStraps and chains\nChecking the load on the way'),
  (7, 'Pedestrians and boda boda', E'School zones\nMotorcycles at junctions'),
  (8, 'Reporting near misses', E'What a near miss is\nHow to report it in the app'),
  (9, 'Alcohol and drugs policy', E'Zero tolerance\nRandom tests'),
  (10, 'Emergency at the roadside', E'Warning triangles\nCalling the control room\nFirst aid kit');

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  m record;
  k integer;
  v_from date;
  v_to date;
  v_id uuid;
  t record;
  x record;
begin
  for m in select * from seed_month loop
    for k in 0..4 loop
      v_from := m.first_day + k * 6;
      v_to := least(v_from + 4, (m.first_day + interval '1 month - 1 day')::date);
      insert into public.toolbox_plans (company_id, week_number, month, date_from, date_to, created_at)
      values (v_co, extract(week from v_from)::integer, m.m, v_from, v_to, pg_temp.at(m.first_day - 3, '10:00'))
      returning id into v_id;
      for t in select * from seed_topics where n in (1 + (m.m * 5 + k) % 10, 1 + (m.m * 5 + k + 3) % 10) order by n loop
        insert into public.toolbox_topics (company_id, plan_id, title, subtopics_text, created_at)
        values (v_co, v_id, t.title, t.subtopics, pg_temp.at(m.first_day - 3, '10:00'));
      end loop;
      -- Talks already given: covered, and who attended (the drivers working that day).
      if v_to < v_d1 and public.has_permission('expenses.trainings.toolbox', 'edit') then
        for x in select s.id from public.toolbox_subtopics s join public.toolbox_topics tt on tt.id = s.topic_id where tt.plan_id = v_id loop
          perform public.toolbox_cover('subtopic', x.id, true);
        end loop;
        update public.toolbox_subtopics s set covered_at = pg_temp.at(v_from, '07:30')
        from public.toolbox_topics tt where tt.id = s.topic_id and tt.plan_id = v_id;
        update public.toolbox_topics set covered_at = case when covered then pg_temp.at(v_from, '07:30') end where plan_id = v_id;
        insert into public.toolbox_attendance (company_id, toolbox_plan_id, driver_id, attended, created_at)
        select v_co, v_id, sd.driver_id, sd.shift not in ('off', 'sick', 'leave'), pg_temp.at(v_from, '08:00')
        from seed_day sd where sd.d = v_from;
      end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 16. Safety: incidents (five a month: near misses and minor accidents) with the vehicles,
--     anyone hurt, and what was done
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  m record;
  r record;
  k integer;
  v_id uuid;
  v_at timestamptz;
  v_type text;
  v_cat text;
  v_road text;
  v_district text;
  v_status text;
  v_step uuid;
begin
  for m in select * from seed_month loop
    for k in 1..5 loop
      select sd.*, s.time_from into r from seed_day sd join seed_shift s on s.code = sd.shift
      where sd.works and sd.d between m.first_day and m.last_day order by random() limit 1;
      continue when r.i is null;
      v_at := least(pg_temp.at(r.d, make_time(pg_temp.rnd(7, 18), pg_temp.rnd(0, 59), 0)), now() - interval '3 hours');
      v_type := case when k <= 3 then 'near_miss' else 'accident' end;
      v_cat := case when v_type = 'near_miss' then null when m.m in (3, 9) and k = 5 then 'M' when m.m in (6, 11) and k = 5 then 'S' else 'O' end;
      v_road := pg_temp.pick(array['Bagamoyo Road', 'Nyerere Road', 'Morogoro Road', 'Mandela Road', 'Kilwa Road', 'Sam Nujoma Road', 'Ali Hassan Mwinyi Road']);
      v_district := case v_road when 'Kilwa Road' then 'Temeke' when 'Nyerere Road' then 'Ilala' when 'Mandela Road' then 'Ubungo'
                                when 'Morogoro Road' then 'Ubungo' else 'Kinondoni' end;
      v_status := case when r.d < v_d1 - 21 then 'closed' when r.d < v_d1 - 7 then 'under_review' else 'open' end;
      insert into public.incidents (company_id, occurred_at, incident_type, crash_category, status, region, district, ward, road_name,
        description, driver_source, driver_id, other_actions, created_at)
      values (v_co, v_at, v_type, v_cat, v_status, 'Dar es Salaam', v_district, null, v_road,
        case when v_type = 'near_miss' then pg_temp.pick(array[
            'A motorcycle cut across in front of the vehicle at the junction; the driver braked in time.',
            'A pedestrian crossed outside the zebra crossing; the driver stopped safely.',
            'A truck overtook on a bend and came into our lane; the driver moved to the shoulder.',
            'The vehicle skidded slightly on a wet road while braking; no contact.'])
          when v_cat = 'O' then pg_temp.pick(array[
            'Reversing in the yard, the vehicle touched a gate post. Rear bumper scratched.',
            'Rear-ended at low speed in traffic. Tail lamp broken.',
            'Side mirror hit by a passing minibus (daladala).'])
          when v_cat = 'M' then 'Hit from the side at a junction; the passenger hurt a shoulder and was off work for two days.'
          else 'A motorcyclist hit the side of the vehicle and was treated at the hospital.' end,
        'fleet', r.driver_id,
        case when v_type = 'near_miss' then 'Talked through with the driver; topic added to the next toolbox talk.'
             else 'Police informed, photos taken, insurer notified, vehicle checked at the garage.' end,
        v_at + interval '1 hour')
      returning id into v_id;
      insert into public.incident_vehicles (company_id, incident_id, vehicle_source, vehicle_id, created_at)
      values (v_co, v_id, 'fleet', r.vehicle_id, v_at + interval '1 hour');
      if v_type = 'accident' and v_cat <> 'O' then
        insert into public.incident_vehicles (company_id, incident_id, vehicle_source, registration, make, model, yom, owner_name, created_at)
        values (v_co, v_id, 'other', 'MC ' || pg_temp.rnd(100, 999) || ' ' || pg_temp.pick(array['DFG', 'EKL', 'CTR']),
          case when v_cat = 'S' then 'Boxer' else 'Toyota' end, case when v_cat = 'S' then 'BM 150' else 'IST' end, 2017, 'Private owner', v_at + interval '1 hour');
        insert into public.incident_people (company_id, incident_id, kind, name, sex, age, contact, address, created_at)
        values (v_co, v_id, 'injured', pg_temp.pick(array['Abdallah Said', 'Mariam Hassan', 'Godfrey Mushi']), 'male', pg_temp.rnd(22, 45),
          '+2557' || pg_temp.rnd(10000000, 99999999), 'Dar es Salaam', v_at + interval '2 hours');
      end if;
      update public.incidents set closed_at = case when status = 'closed' then v_at + make_interval(days => pg_temp.rnd(3, 14)) end where id = v_id;
      -- Post-crash response, step I: who it was reported to (the HSE email is not sent: see the end).
      continue when not public.has_permission('expenses.safety.incidents', 'edit');
      v_step := public.incident_step_open(v_id, 'escalation');
      perform public.incident_step_save(v_step, jsonb_build_object(
        'internal_reported', true, 'internal_name', (select adm_name from seed_ctx), 'internal_phone', '+255 754 300 100',
        'police_reported', v_type = 'accident', 'police_name', case when v_type = 'accident' then 'Traffic police, ' || v_district end,
        'police_phone', case when v_type = 'accident' then '112' end,
        'insurance_reported', v_type = 'accident' and v_cat <> 'O', 'insurance_name', case when v_type = 'accident' and v_cat <> 'O' then 'Claims desk' end,
        'insurance_phone', case when v_type = 'accident' and v_cat <> 'O' then '+255 22 211 0000' end,
        'insurance_email', case when v_type = 'accident' and v_cat <> 'O' then 'claims@example.com' end,
        'hse_email', 'hse@example.com'));
      perform public.incident_step_close(v_step);
      update public.incident_response_steps set opened_at = v_at + interval '30 minutes', closed_at = v_at + interval '2 hours', created_at = v_at + interval '30 minutes'
      where id = v_step;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 17. Timesheets: each driver, each month, day by day from the roster (public holidays,
--     sick and leave days); approved by the fleet manager and the HOD. Last month waits for the
--     HOD; this month is still being filled in.
-- ---------------------------------------------------------------------------------------
create temp table seed_holiday (d date primary key) on commit drop;
insert into seed_holiday values ('2026-01-01'), ('2026-01-12'), ('2026-03-20'), ('2026-04-03'), ('2026-04-06'), ('2026-04-07'),
  ('2026-04-26'), ('2026-05-01'), ('2026-05-27'), ('2026-07-07'), ('2026-08-08'), ('2026-08-26'), ('2026-10-14'), ('2026-12-09'), ('2026-12-25'), ('2026-12-26');

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_adm uuid := (select adm from seed_ctx);
  v_adm_name text := (select adm_name from seed_ctx);
  v_cur integer := (select max(sm.m) from seed_month sm);
  m record;
  d record;
  v_id uuid;
  v_sent timestamptz;
begin
  if not pg_temp.can_approve('expenses.timesheet', 'expenses.timesheet.hod') then
    raise notice 'Timesheets skipped: the package or the admin role does not include them.';
    return;
  end if;
  for m in select * from seed_month loop
    for d in select * from seed_d order by i loop
      v_sent := pg_temp.at(m.last_day, '17:00');
      insert into public.timesheets (company_id, employee_id, driver_id, employee_name, employment_number, employer, job_title, department,
        period_month, employee_signature, coordinator_name, coordinator_signature, status, created_at)
      values (v_co, d.profile_id, d.id, d.full_name, 'DRV-' || lpad((100 + d.i)::text, 4, '0'),
        (select name from public.companies where id = v_co), 'Driver', 'Fleet operations', m.first_day,
        case when m.m < v_cur then pg_temp.sig(d.full_name, d.profile_id, v_sent) end, v_adm_name,
        case when m.m < v_cur then pg_temp.sig(v_adm_name, v_adm, v_sent) end, 'draft', pg_temp.at(m.first_day, '08:00'))
      returning id into v_id;
      insert into public.timesheet_days (company_id, timesheet_id, work_date, day_type, shift, time_in, time_out, break_from, break_to,
        overtime_hours, special_overtime_hours, remarks, created_at)
      select v_co, v_id, sd.d,
        case when sd.shift in ('sick', 'leave') then sd.shift
             when sd.shift = 'off' then 'rest'
             when h.d is not null then 'public_holiday' else 'work' end,
        coalesce(s.code, 'day'),
        case when s.code is not null or sd.shift = 'standby' then coalesce(s.time_from, '06:00') end,
        case when s.code is not null or sd.shift = 'standby' then coalesce(s.time_to, '14:00') + case when random() < 0.12 then interval '2 hours' else interval '0' end end,
        case when s.code is not null or sd.shift = 'standby' then coalesce(s.break_from, '10:00') end,
        case when s.code is not null or sd.shift = 'standby' then coalesce(s.break_to, '11:00') end,
        0, 0,
        case sd.shift when 'sick' then 'Sick sheet from the clinic' when 'leave' then 'Annual leave' when 'standby' then 'Standby' end,
        pg_temp.at(sd.d, '20:00')
      from seed_day sd left join seed_shift s on s.code = sd.shift left join seed_holiday h on h.d = sd.d
      where sd.i = d.i and sd.d between m.first_day and m.last_day;
      if m.m < v_cur then
        perform public.submit_request('timesheets', v_id);
        if m.m = v_cur - 1 and d.i % 2 = 0 then
          perform pg_temp.approve_until_last('timesheets', v_id);
          perform pg_temp.settle('timesheets', v_id, v_sent, v_sent + interval '1 day');
        else
          perform pg_temp.approve('timesheets', v_id);
          perform pg_temp.settle('timesheets', v_id, v_sent, v_sent + interval '2 days');
        end if;
      end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 18. Leave: each user's 2026 plan (which sets their balance) and leave requests (six a month),
--     approved by the fleet manager, HR and the HOD. Leave settings decide what each person may take
--     (by gender) and how many days, so requests are only for users whose gender is set.
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_users integer;
  v_annual uuid := (select id from public.leave_categories where company_id = (select co from seed_ctx) and deleted_at is null and is_active and applies_to = 'all' and counts_against_balance order by sort_order, name limit 1);
  v_sick uuid := (select id from public.leave_categories where company_id = (select co from seed_ctx) and deleted_at is null and is_active and applies_to = 'all' and not counts_against_balance order by (name ilike 'sick%') desc, sort_order, name limit 1);
  v_other uuid;
  v_left numeric;
  u record;
  m record;
  k integer;
  v_plan uuid;
  v_id uuid;
  v_from date;
  v_days integer;
  v_cat uuid;
  v_sent timestamptz;
  v_n integer := 0;
begin
  if not pg_temp.can_approve('expenses.leave.requests', 'expenses.leave.requests.hr', 'expenses.leave.requests.hod') then
    raise notice 'Leave skipped: the package or the admin role does not include it.';
    return;
  end if;
  create temp table seed_leave_users on commit drop as
  select row_number() over (order by su.n)::integer as n, su.id, su.full_name, p.sex
  from seed_users su join public.profiles p on p.id = su.id
  where public.leave_person_sex(su.id, null) is not null;
  v_users := (select count(*) from seed_leave_users);
  if v_users = 0 then
    raise notice 'Leave skipped: no user has a gender yet (Settings > Users).';
    return;
  end if;
  for u in select * from seed_users order by n loop
    insert into public.leave_plans (company_id, employee_id, employee_name, plan_year, planned_months, entitled_days, carried_forward_days, created_at)
    values (v_co, u.id, u.full_name, 2026, array[(1 + (u.n * 4) % 12)::text, (1 + (u.n * 4 + 6) % 12)::text], 28, u.n % 6, pg_temp.at(date '2026-01-06', '09:00'))
    returning id into v_plan;
    insert into public.leave_plan_rows (company_id, leave_plan_id, date_from, date_to, category_id, notes, created_at)
    values
      (v_co, v_plan, make_date(2026, 1 + (u.n * 4) % 12, 10), make_date(2026, 1 + (u.n * 4) % 12, 16), v_annual, 'First half of the year', pg_temp.at(date '2026-01-06', '09:00')),
      (v_co, v_plan, make_date(2026, 1 + (u.n * 4 + 6) % 12, 8), make_date(2026, 1 + (u.n * 4 + 6) % 12, 15), v_annual, 'Second half of the year', pg_temp.at(date '2026-01-06', '09:00'));
  end loop;

  for m in select * from seed_month loop
    for k in 1..6 loop
      v_n := v_n + 1;
      select * into u from seed_leave_users where n = 1 + ((v_n + m.m) % v_users);
      v_from := m.first_day + pg_temp.rnd(0, greatest(m.last_day - m.first_day - 1, 0));
      -- The last request of this month is for later in the month (still waiting).
      if m.m = (select max(sm.m) from seed_month sm) and k = 6 then
        v_from := v_d1 + 7;
      end if;
      v_days := case when k <= 3 then pg_temp.rnd(2, 4) else pg_temp.rnd(1, 2) end;
      -- Another type the person may take (not Annual, Sick or Maternity), for example Compassionate Leave.
      v_other := (select id from public.leave_categories where company_id = v_co and deleted_at is null and is_active
        and applies_to in ('all', u.sex::text) and id not in (v_annual, v_sick) and days_entitled between 1 and 30
        order by sort_order desc, name limit 1);
      v_cat := case when k <= 3 then v_annual when k = 4 then coalesce(v_other, v_sick) else v_sick end;
      -- Within the days left of that type this year, else Sick Leave.
      select d.total_days - d.used_days - d.pending_days into v_left
      from public.leave_type_days(u.id, null, v_cat, extract(year from v_from)::int, null) d;
      if coalesce(v_left, 0) < v_days then
        v_cat := v_sick;
      end if;
      v_sent := pg_temp.at(v_from - 5, '09:30');
      insert into public.leave_requests (company_id, employee_id, category_id, date_from, date_to, reason, status, created_at)
      values (v_co, u.id, v_cat, v_from, v_from + v_days - 1,
        case when v_cat = v_annual then 'Family time' when v_cat = v_sick then 'Unwell, sick sheet attached' else 'Family matter' end,
        'submitted', v_sent)
      returning id into v_id;
      if v_from >= v_d1 - 3 then
        perform pg_temp.approve_until_last('leave_requests', v_id);
        perform pg_temp.settle('leave_requests', v_id, v_sent, v_sent + interval '1 day');
      elsif v_n % 19 = 0 then
        perform pg_temp.reject('leave_requests', v_id, 'Two drivers are already on leave that week. Please choose other dates.');
        perform pg_temp.settle('leave_requests', v_id, v_sent, v_sent + interval '1 day');
      else
        perform pg_temp.approve('leave_requests', v_id);
        perform pg_temp.settle('leave_requests', v_id, v_sent, v_sent + interval '2 days');
      end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 19. Petty cash: requests (five a month) approved by the fleet manager and the HOD, the money
--     given by finance, and what was spent from it (which goes to Other expenses)
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_users integer := (select count(*) from seed_users);
  m record;
  u record;
  k integer;
  j integer;
  v_day date;
  v_id uuid;
  v_txn uuid;
  v_amount numeric;
  v_sent timestamptz;
  v_n integer := 0;
  it record;
begin
  if not pg_temp.can_approve('expenses.admin.petty_cash', 'expenses.admin.petty_cash.hod') then
    raise notice 'Petty cash skipped: the package or the admin role does not include it.';
    return;
  end if;
  for m in select * from seed_month loop
    for k in 1..5 loop
      v_n := v_n + 1;
      select * into u from seed_users where n = 1 + (v_n % v_users);
      v_day := m.first_day + pg_temp.rnd(0, m.last_day - m.first_day);
      v_amount := (array[150000, 200000, 250000, 300000, 400000])[pg_temp.rnd(1, 5)];
      v_sent := pg_temp.at(v_day, '09:00');
      insert into public.petty_cash_requests (company_id, request_date, requester_id, requester_name, position, phone, purpose,
        amount_requested_tzs, confirmation, status, created_at)
      values (v_co, v_day, u.id, u.full_name, coalesce(u.job_title, 'Staff'), u.phone,
        pg_temp.pick(array['Small vehicle expenses for the week', 'Parking and toll fees', 'Urgent spares and consumables', 'Office and fleet sundries']),
        v_amount, pg_temp.sig(u.full_name, u.id, v_sent), 'submitted', v_sent)
      returning id into v_id;
      if v_day >= v_d1 - 4 then
        perform pg_temp.approve_until_last('petty_cash_requests', v_id);
        perform pg_temp.settle('petty_cash_requests', v_id, v_sent, v_sent + interval '2 hours');
        continue;
      end if;
      perform pg_temp.approve('petty_cash_requests', v_id);
      perform pg_temp.settle('petty_cash_requests', v_id, v_sent, v_sent + interval '4 hours');
      -- Finance gives the money (with the proof of payment).
      update public.petty_cash_requests set amount_received_tzs = amount_approved_tzs where id = v_id;
      update public.finance_links set created_at = v_sent + interval '4 hours', used_at = v_sent + interval '6 hours', given_by = 'Finance office', amount_given = v_amount
      where table_name = 'petty_cash_requests' and record_id = v_id;
      -- The database asks for the proof of payment and each receipt before money is spent: stand-ins
      -- are used while the spending is recorded, then removed (test data has no files).
      insert into public.attachments (company_id, table_name, row_id, resource_key, bucket, path, label, file_name)
      values (v_co, 'petty_cash_requests', v_id, 'expenses.admin.petty_cash', 'forms', 'seed-temp/' || v_id, 'Proof of payment', 'proof.pdf');
      j := 0;
      for it in
        select * from (values
          ('Parking fees', 6, 'days', 2000), ('Puncture repair', 1, 'job', 15000), ('Engine oil top-up (litres)', 2, 'litres', 16000),
          ('Car wash, outside contract', 1, 'wash', 15000), ('Bulb for the number plate light', 2, 'pcs', 5000), ('Toll fee', 4, 'trips', 3000),
          ('Photocopies of vehicle documents', 20, 'pages', 200), ('Drinking water for the long trip', 2, 'cartons', 9000)) t(description, qty, unit, price)
        order by random() limit pg_temp.rnd(2, 4)
      loop
        j := j + 1;
        v_txn := gen_random_uuid();
        insert into public.attachments (company_id, table_name, row_id, resource_key, bucket, path, label, file_name)
        values (v_co, 'petty_cash_transactions', v_txn, 'expenses.admin.petty_cash', 'forms', 'seed-temp/' || v_txn, 'Receipt', 'receipt.pdf');
        insert into public.petty_cash_transactions (id, company_id, petty_cash_request_id, seq, txn_date, description, quantity, unit, price_tzs,
          receipt_number, vehicle_id, status, created_at)
        values (v_txn, v_co, v_id, j, least(v_day + j, v_d1), it.description, it.qty, it.unit, it.price,
          'R' || lpad((abs(hashtext(v_txn::text)) % 1000000)::text, 6, '0'), (select id from seed_v where i = 1 + (v_n + j) % 10),
          'submitted', pg_temp.at(least(v_day + j, v_d1), '15:00'))
        ;
        perform pg_temp.approve('petty_cash_transactions', v_txn);
        perform pg_temp.settle('petty_cash_transactions', v_txn, pg_temp.at(least(v_day + j, v_d1), '15:00'), pg_temp.at(least(v_day + j, v_d1), '17:00'));
        perform set_config('fms.petty_cash_sync', 'on', true);
        update public.misc_expenses set created_at = pg_temp.at(least(v_day + j, v_d1), '17:00') where petty_cash_transaction_id = v_txn;
        perform set_config('fms.petty_cash_sync', '', true);
      end loop;
      delete from public.attachments where company_id = v_co and path like 'seed-temp/%';
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 20. Shift handovers (Monday, Wednesday and Friday), travel departures and arrivals (six a month
--     each), and vehicle rentals (five a month)
-- ---------------------------------------------------------------------------------------
-- Rental settings, only when the company has none: three rental companies, each with rate cards.
do $$
declare
  v_co uuid := (select co from seed_ctx);
begin
  if exists (select 1 from public.rental_rate_cards where company_id = v_co and deleted_at is null) then return; end if;
  insert into public.rental_companies (company_id, name, contact_person, phone, email)
  select v_co, x.name, x.contact, x.phone, x.email from (values
    ('Savannah Car Hire Ltd', 'Neema Mrema', '+255754201330', 'bookings@savannah-hire.co.tz'),
    ('Kilimanjaro Fleet Rentals', 'Joseph Lyimo', '+255713448902', 'rentals@kilifleet.co.tz'),
    ('Coastal 4x4 Hire', 'Mwanaisha Said', '+255767109284', 'hire@coastal4x4.co.tz')) x(name, contact, phone, email)
  where not exists (select 1 from public.rental_companies c where c.company_id = v_co and lower(c.name) = lower(x.name) and c.deleted_at is null);
  insert into public.rental_rate_cards (company_id, rental_company_id, vehicle_type, cost_depreciation_tzs, cost_insurance_tzs, cost_licence_tzs,
    cost_maintenance_tzs, cost_tyres_tzs, cost_driver_tzs, cost_admin_tzs, cost_other_tzs, billable_days, markup_pct, rate_from, daily_rate_tzs,
    standby_factor, fuel_included, fuel_per_day_tzs, daily_vat_pct, km_method, rate_per_km_tzs, fixed_fee_tzs, included_km, excess_rate_tzs, km_vat_pct)
  select v_co, c.id, t.vehicle_type, t.dep, 150000, 50000, 300000, 200000, 700000, 100000, 100000, 22, 20,
    case when c.name like 'Coastal%' then 'typed' else 'costs' end, case when c.name like 'Coastal%' then t.typed end,
    0.5, c.name like 'Kilimanjaro%', case when c.name like 'Kilimanjaro%' then 60000 else 0 end, 18,
    case when c.name like 'Savannah%' then 'km_only' else 'fixed_excess' end, t.per_km, t.fixed, t.incl, t.excess, 18
  from public.rental_companies c
  cross join (values
    ('4WD Pickup', 600000, 150000::numeric, 1500::numeric, 3000000::numeric, 2000::numeric, 800::numeric),
    ('Land Cruiser Hardtop', 900000, 200000, 1900, 3800000, 2000, 1000),
    ('Coaster bus', 1200000, 260000, 2400, 5200000, 2500, 1300)) t(vehicle_type, dep, typed, per_km, fixed, incl, excess)
  where c.company_id = v_co and c.deleted_at is null
    and c.name in ('Savannah Car Hire Ltd', 'Kilimanjaro Fleet Rentals', 'Coastal 4x4 Hire');
end $$;

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_d1 date := (select d1 from seed_ctx);
  v_users integer := (select count(*) from seed_users);
  v_day date;
  v_id uuid;
  v_out record;
  v_in record;
  v_s record;
  v_n integer := 0;
  v_inc text;
begin
  for v_day in select x::date from generate_series((select d0 from seed_ctx), v_d1, interval '1 day') x where extract(isodow from x) in (1, 3, 5) loop
    v_n := v_n + 1;
    select * into v_out from seed_users where n = 1 + (v_n % v_users);
    select * into v_in from seed_users where n = 1 + ((v_n + 1) % v_users);
    select * into v_s from seed_shift order by ord limit 1;
    select string_agg(i.description, ' ') into v_inc from public.incidents i
    where i.company_id = v_co and (i.occurred_at at time zone 'Africa/Dar_es_Salaam')::date = v_day - 1;
    insert into public.shift_handovers (company_id, handover_date, shift, outgoing_coordinator, incoming_coordinator, handover_time, location,
      cond_general, cond_tires, cond_water, cond_oil, cond_lights, cond_brakes, cond_spare, cond_clean, cond_clean_remarks,
      q_accident, q_incident, q_incident_details, q_defects, q_defects_details, q_complaints, q_unresolved, other_info,
      outgoing_signature, incoming_signature, remarks, created_at)
    values (v_co, v_day, v_s.label, v_out.full_name, v_in.full_name, v_s.time_from, 'Control room, head office',
      'good', case when v_n % 5 = 0 then 'fair' else 'good' end, 'good', 'good', case when v_n % 7 = 0 then 'fair' else 'good' end,
      'good', 'good', case when v_n % 3 = 0 then 'fair' else 'good' end, case when v_n % 3 = 0 then 'Two vehicles due for a wash' end,
      'no', case when v_inc is not null then 'yes' else 'no' end, v_inc,
      case when v_n % 6 = 0 then 'yes' else 'no' end, case when v_n % 6 = 0 then 'Brake light of one vehicle reported; booked at the garage.' end,
      'no', 'no', case when v_n % 4 = 0 then 'Fuel card of the van to be collected from the bank.' end,
      pg_temp.sig(v_out.full_name, v_out.id, pg_temp.at(v_day, v_s.time_from)), pg_temp.sig(v_in.full_name, v_in.id, pg_temp.at(v_day, v_s.time_from)),
      null, pg_temp.at(v_day, v_s.time_from))
    returning id into v_id;
    insert into public.shift_handover_personnel (company_id, handover_id, driver_id, on_duty, vehicle_id, remarks, created_at)
    select v_co, v_id, sd.driver_id, case when sd.shift = v_s.code then 'yes' else 'no' end, case when sd.shift = v_s.code then sd.vehicle_id end,
      case sd.shift when 'sick' then 'Sick' when 'leave' then 'On leave' when 'standby' then 'Standby' when 'off' then 'Off duty' end,
      pg_temp.at(v_day, v_s.time_from)
    from seed_day sd where sd.d = v_day order by sd.i;
    insert into public.shift_handover_vehicles (company_id, handover_id, vehicle_id, driver_id, opening_km, closing_km, fuel_filled, fuel_level, remarks, created_at)
    select v_co, v_id, sd.vehicle_id, sd.driver_id, p.odo_start, p.odo_end,
      case when exists (select 1 from public.fuel_requests f where f.vehicle_id = sd.vehicle_id and f.request_date = v_day - 1) then 'yes' else 'no' end,
      (array['quarter', 'half', 'three_quarters', 'full'])[1 + (sd.i + v_n) % 4],
      case when p.in_garage then 'At the garage' when not p.works then 'Parked' end, pg_temp.at(v_day, v_s.time_from)
    from seed_day sd join seed_day p on p.i = sd.i and p.d = v_day - 1
    where sd.d = v_day order by sd.i;
    insert into public.shift_handover_phones (company_id, handover_id, phone_type, phone_number, status, remarks, created_at)
    values
      (v_co, v_id, 'mobile', '+255 754 300 100', 'working', null, pg_temp.at(v_day, v_s.time_from)),
      (v_co, v_id, 'satellite', '+881 631 555 210', case when v_n % 9 = 0 then 'not_working' else 'working' end,
        case when v_n % 9 = 0 then 'Battery not charging; sent for repair' end, pg_temp.at(v_day, v_s.time_from)),
      (v_co, v_id, 'radio', 'Channel 4', 'working', null, pg_temp.at(v_day, v_s.time_from));
  end loop;
end $$;

do $$
declare
  v_co uuid := (select co from seed_ctx);
  v_users integer := (select count(*) from seed_users);
  m record;
  r record;
  u record;
  k integer;
  v_dir text;
  v_mode text;
  v_term text;
  v_ftime time;
  v_n integer := 0;
  v_names text;
  v_card record;
  v_method text;
  v_odo numeric;
begin
  for m in select * from seed_month loop
    for k in 1..12 loop
      v_n := v_n + 1;
      v_dir := case when k % 2 = 1 then 'departure' else 'arrival' end;
      select sd.* into r from seed_day sd join seed_shift s on s.code = sd.shift and s.ord = 0
      where sd.works and sd.d between m.first_day and m.last_day order by random() limit 1;
      continue when r.i is null;
      select * into u from seed_users where n = 1 + (v_n % v_users);
      v_mode := case when k in (3, 4) then 'railway' when k = 5 then 'bus' when k = 6 then 'marine' else 'air' end;
      v_term := case v_mode
        when 'air' then pg_temp.pick(array['JNIA Terminal 3 (Dar es Salaam)', 'JNIA Terminal 3 (Dar es Salaam)', 'JNIA Terminal 1 (Dar es Salaam)'])
        when 'railway' then 'JPM Terminal (Dar es Salaam)'
        when 'marine' then 'Dar es Salaam Ferry Terminal (Dar – Zanzibar)' end;
      v_ftime := make_time(pg_temp.rnd(9, 13), (array[0, 15, 30, 45])[pg_temp.rnd(1, 4)], 0);
      v_names := (select string_agg(x, E'\n') from (select x from unnest(array['Dr. Amina Salum', 'Eng. Felix Mrema', 'Ms. Sarah Collins', 'Mr. Kelvin Otieno',
                   'Mr. Rashidi Mbwana', 'Ms. Lucy Wanjiru', 'Mr. Thomas Berg', 'Ms. Zainabu Ali']) x order by random() limit pg_temp.rnd(1, 3)) y);
      insert into public.travel_movements (company_id, direction, travel_date, travellers, traveller_email, traveller_phone, transport_mode, terminal, bus_terminal,
        flight, flight_time, pickup_from, pickup_time, transport_to, host, driver_id, vehicle_id, notes, created_at)
      values (v_co, v_dir, r.d, v_names, 'traveller' || v_n || '@example.com', '+2557' || pg_temp.rnd(10000000, 99999999), v_mode, v_term,
        case when v_mode = 'bus' then 'Magufuli Bus Terminal' end,
        case v_mode when 'air' then pg_temp.pick(array['PW 712', 'TC 105', 'ET 815', 'KQ 482', 'TC 211']) when 'railway' then 'SGR ' || pg_temp.rnd(1000, 1999)
          when 'marine' then 'Azam Marine ' || pg_temp.rnd(1, 6) else 'Bus ' || pg_temp.pick(array['Tahmeed', 'Shabiby', 'Kilimanjaro Express']) end,
        v_ftime,
        case when v_dir = 'departure' then 'Head office, Masaki' else coalesce(v_term, 'Magufuli Bus Terminal') end,
        case when v_dir = 'departure' then v_ftime - make_interval(mins => case when v_term like 'JNIA%' then 210 when v_mode = 'air' then 180 else 90 end) else v_ftime + interval '20 minutes' end,
        case when v_dir = 'departure' then coalesce(v_term, 'Magufuli Bus Terminal') else pg_temp.pick(array['Head office, Masaki', 'Serena Hotel, city centre', 'Hyatt Regency, Kilimanjaro']) end,
        u.full_name, r.driver_id, r.vehicle_id, null, pg_temp.at(r.d - 2, '11:00'));
    end loop;

    -- Rentals (vehicles we hire): five a month, three daily, one KM only and one Fixed + excess, with the
    -- rates of the rate card of their company and vehicle type.
    for k in 1..5 loop
      select sd.d into r from seed_day sd where sd.d = pg_temp.mday(m.m, 1 + (k * 5 + m.m) % 26) limit 1;
      continue when r.d is null;
      select c.*, rc.name as company_name into v_card from public.rental_rate_cards c join public.rental_companies rc on rc.id = c.rental_company_id
      where c.company_id = v_co and c.deleted_at is null and rc.deleted_at is null
      order by c.vehicle_type, rc.name offset (m.m * 5 + k) % (select count(*) from public.rental_rate_cards where company_id = v_co and deleted_at is null) limit 1;
      v_method := case k when 2 then 'km_only' when 4 then 'fixed_excess' else 'daily' end;
      v_odo := 20000 + ((m.m * 7 + k) * 7919) % 90000;
      insert into public.vehicle_rentals (company_id, booking_ref, rental_company_id, vehicle_type, registration, date_from, date_to, method,
        fuel_included, cost_depreciation_tzs, cost_insurance_tzs, cost_licence_tzs, cost_maintenance_tzs, cost_tyres_tzs, cost_driver_tzs, cost_admin_tzs, cost_other_tzs,
        billable_days, markup_pct, rate_from, daily_rate_tzs, standby_factor, fuel_per_day_tzs, rental_days, standby_days,
        opening_km, closing_km, rate_per_km_tzs, fixed_fee_tzs, included_km, excess_rate_tzs, other_charges_tzs, vat_pct, notes, created_at)
      values (v_co, 'RNT-2026-' || lpad((m.m * 10 + k)::text, 3, '0'), v_card.rental_company_id, v_card.vehicle_type,
        'T ' || (300 + ((m.m * 5 + k) * 37) % 600) || ' ' || chr(65 + (m.m + k) % 26) || chr(65 + (m.m * 3 + k) % 26) || chr(65 + (k * 7) % 26),
        r.d, r.d + case k when 1 then 14 when 5 then 6 else 9 end, v_method,
        v_card.fuel_included, v_card.cost_depreciation_tzs, v_card.cost_insurance_tzs, v_card.cost_licence_tzs, v_card.cost_maintenance_tzs,
        v_card.cost_tyres_tzs, v_card.cost_driver_tzs, v_card.cost_admin_tzs, v_card.cost_other_tzs,
        v_card.billable_days, v_card.markup_pct, v_card.rate_from, v_card.daily_rate_tzs, v_card.standby_factor, v_card.fuel_per_day_tzs,
        case k when 1 then 15 when 5 then 7 else 10 end, case when k = 1 then 2 else 0 end,
        case when v_method <> 'daily' then v_odo end, case when v_method <> 'daily' then v_odo + case k when 2 then 1450 else 2600 end end,
        v_card.rate_per_km_tzs, v_card.fixed_fee_tzs, v_card.included_km, v_card.excess_rate_tzs,
        case when k = 5 then 30000 else 0 end, case when v_method = 'daily' then v_card.daily_vat_pct else v_card.km_vat_pct end,
        case k when 1 then 'With driver' when 5 then 'Airport pick-up included' else null end, pg_temp.at(r.d - 3, '10:00'));
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------
-- 21. Clean up: no email or SMS goes out for the test data, and no notification, approval link
--     or audit entry is left from making it
-- ---------------------------------------------------------------------------------------
do $$
declare
  v_co uuid := (select co from seed_ctx);
begin
  delete from public.message_outbox where company_id = v_co or created_at = now();
  delete from public.notifications where company_id = v_co or created_at = now();
  delete from public.approval_links where company_id = v_co;
  delete from public.audit_log where company_id = v_co or created_at = now();
  delete from public.record_views where company_id = v_co;
  delete from public.attachments where company_id = v_co and path like 'seed-temp/%';
end $$;

-- What was made: each page's records, and the fewest in any month (where a page lists by month).
select x.page, x.records, x.fewest_in_a_month
from (
  select 1 as o, 'Vehicles' as page, count(*) as records, null::bigint as fewest_in_a_month from public.vehicles where company_id = (select co from seed_ctx)
  union all select 2, 'Drivers', count(*), null from public.drivers where company_id = (select co from seed_ctx)
  union all select 3, 'KM log', count(*), (select min(n) from (select count(*) n from public.km_logs where company_id = (select co from seed_ctx) group by date_trunc('month', log_date)) y) from public.km_logs where company_id = (select co from seed_ctx)
  union all select 4, 'Daily inspections', count(*), (select min(n) from (select count(*) n from public.daily_inspections where company_id = (select co from seed_ctx) and frequency = 'daily' group by date_trunc('month', inspection_date)) y) from public.daily_inspections where company_id = (select co from seed_ctx) and frequency = 'daily'
  union all select 5, 'Weekly inspections', count(*), (select min(n) from (select count(*) n from public.daily_inspections where company_id = (select co from seed_ctx) and frequency = 'weekly' group by date_trunc('month', inspection_date)) y) from public.daily_inspections where company_id = (select co from seed_ctx) and frequency = 'weekly'
  union all select 6, 'Third-party inspections', count(*), (select min(n) from (select count(*) n from public.third_party_inspections where company_id = (select co from seed_ctx) group by date_trunc('month', inspection_date)) y) from public.third_party_inspections where company_id = (select co from seed_ctx)
  union all select 7, 'Trip requests', count(*), (select min(n) from (select count(*) n from public.vehicle_requests where company_id = (select co from seed_ctx) group by date_trunc('month', date_needed)) y) from public.vehicle_requests where company_id = (select co from seed_ctx)
  union all select 8, 'Fuel requests', count(*), (select min(n) from (select count(*) n from public.fuel_requests where company_id = (select co from seed_ctx) group by date_trunc('month', request_date)) y) from public.fuel_requests where company_id = (select co from seed_ctx)
  union all select 9, 'Job cards (maintenance)', count(*), (select min(n) from (select count(*) n from public.maintenance_costs where company_id = (select co from seed_ctx) and work_type = 'maintenance' group by date_trunc('month', cost_date)) y) from public.maintenance_costs where company_id = (select co from seed_ctx) and work_type = 'maintenance'
  union all select 10, 'Job cards (repairs)', count(*), (select min(n) from (select count(*) n from public.maintenance_costs where company_id = (select co from seed_ctx) and work_type = 'repairs' group by date_trunc('month', cost_date)) y) from public.maintenance_costs where company_id = (select co from seed_ctx) and work_type = 'repairs'
  union all select 11, 'Work orders', count(*), (select min(n) from (select count(*) n from public.maintenance_work_orders where company_id = (select co from seed_ctx) group by date_trunc('month', order_date)) y) from public.maintenance_work_orders where company_id = (select co from seed_ctx)
  union all select 12, 'Spare parts', count(*), (select min(n) from (select count(*) n from public.maintenance_spare_parts where company_id = (select co from seed_ctx) group by date_trunc('month', part_date)) y) from public.maintenance_spare_parts where company_id = (select co from seed_ctx)
  union all select 13, 'Invoices', count(*), (select min(n) from (select count(*) n from public.maintenance_invoices where company_id = (select co from seed_ctx) group by date_trunc('month', invoice_date)) y) from public.maintenance_invoices where company_id = (select co from seed_ctx)
  union all select 14, 'Purchase orders', count(*), (select min(n) from (select count(*) n from public.maintenance_purchase_orders where company_id = (select co from seed_ctx) group by date_trunc('month', po_date)) y) from public.maintenance_purchase_orders where company_id = (select co from seed_ctx)
  union all select 15, 'Tyre requests', count(*), (select min(n) from (select count(*) n from public.tyre_requests where company_id = (select co from seed_ctx) group by date_trunc('month', request_date)) y) from public.tyre_requests where company_id = (select co from seed_ctx)
  union all select 16, 'Car washes', count(*), (select min(n) from (select count(*) n from public.wash_requests where company_id = (select co from seed_ctx) group by date_trunc('month', request_date)) y) from public.wash_requests where company_id = (select co from seed_ctx)
  union all select 17, 'Other expenses', count(*), (select min(n) from (select count(*) n from public.misc_expenses where company_id = (select co from seed_ctx) group by date_trunc('month', expense_date)) y) from public.misc_expenses where company_id = (select co from seed_ctx)
  union all select 18, 'Fuel cost', count(*), (select min(n) from (select count(*) n from public.fuel_expenses where company_id = (select co from seed_ctx) group by date_trunc('month', expense_date)) y) from public.fuel_expenses where company_id = (select co from seed_ctx)
  union all select 19, 'Mandatory trainings', count(*), (select min(n) from (select count(*) n from public.mandatory_trainings where company_id = (select co from seed_ctx) group by date_trunc('month', date_completed)) y) from public.mandatory_trainings where company_id = (select co from seed_ctx)
  union all select 20, 'Toolbox talks', count(*), (select min(n) from (select count(*) n from public.toolbox_plans where company_id = (select co from seed_ctx) group by date_trunc('month', date_from)) y) from public.toolbox_plans where company_id = (select co from seed_ctx)
  union all select 21, 'Incidents', count(*), (select min(n) from (select count(*) n from public.incidents where company_id = (select co from seed_ctx) group by date_trunc('month', occurred_at)) y) from public.incidents where company_id = (select co from seed_ctx)
  union all select 22, 'Roster (sick, standby, leave days)', count(*), (select min(n) from (select count(*) n from public.fleet_rosters where company_id = (select co from seed_ctx) group by date_trunc('month', roster_date)) y) from public.fleet_rosters where company_id = (select co from seed_ctx)
  union all select 23, 'Timesheets', count(*), (select min(n) from (select count(*) n from public.timesheets where company_id = (select co from seed_ctx) group by period_month) y) from public.timesheets where company_id = (select co from seed_ctx)
  union all select 24, 'Leave requests', count(*), (select min(n) from (select count(*) n from public.leave_requests where company_id = (select co from seed_ctx) and date_from <= (select d1 from seed_ctx) group by date_trunc('month', date_from)) y) from public.leave_requests where company_id = (select co from seed_ctx)
  union all select 25, 'Outstation allowances', count(*), (select min(n) from (select count(*) n from public.outstation_requests where company_id = (select co from seed_ctx) group by date_trunc('month', date_from)) y) from public.outstation_requests where company_id = (select co from seed_ctx)
  union all select 26, 'Petty cash requests', count(*), (select min(n) from (select count(*) n from public.petty_cash_requests where company_id = (select co from seed_ctx) group by date_trunc('month', request_date)) y) from public.petty_cash_requests where company_id = (select co from seed_ctx)
  union all select 27, 'Shift handovers', count(*), (select min(n) from (select count(*) n from public.shift_handovers where company_id = (select co from seed_ctx) group by date_trunc('month', handover_date)) y) from public.shift_handovers where company_id = (select co from seed_ctx)
  union all select 28, 'Travel departures', count(*), (select min(n) from (select count(*) n from public.travel_movements where company_id = (select co from seed_ctx) and direction = 'departure' group by date_trunc('month', travel_date)) y) from public.travel_movements where company_id = (select co from seed_ctx) and direction = 'departure'
  union all select 29, 'Travel arrivals', count(*), (select min(n) from (select count(*) n from public.travel_movements where company_id = (select co from seed_ctx) and direction = 'arrival' group by date_trunc('month', travel_date)) y) from public.travel_movements where company_id = (select co from seed_ctx) and direction = 'arrival'
  union all select 30, 'Vehicle rentals', count(*), (select min(n) from (select count(*) n from public.vehicle_rentals where company_id = (select co from seed_ctx) group by date_trunc('month', date_from)) y) from public.vehicle_rentals where company_id = (select co from seed_ctx)
  union all select 31, 'Chat (vehicle requests)', count(*), (select min(n) from (select count(*) n from public.chat_messages where company_id = (select co from seed_ctx) and kind = 'request' group by date_trunc('month', created_at)) y) from public.chat_messages where company_id = (select co from seed_ctx) and kind = 'request'
  union all select 32, 'Reminders', count(*), null from public.reminders where company_id = (select co from seed_ctx)
) x
order by x.o;

commit;
