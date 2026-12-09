-- 63: Car wash categories kept by the admin (name and price) and service providers picked from a
-- list; the wash odometer is the vehicle's latest reading. Job cards list the spare parts used on
-- each line with their cost (labour + spare parts = total). Incidents keep when they were closed.
-- Fleet data reports per vehicle and month: Km start, Km end, Km run and Odometer, then the costs
-- (fuel, maintenance, repair, miscellaneous, tyres, car wash).

-- ---------------------------------------------------------------------------
-- (1) Wash categories: the price list becomes a list the admin keeps (add, rename, remove).
-- ---------------------------------------------------------------------------
alter table public.wash_prices drop constraint if exists wash_prices_category_check;
alter table public.wash_prices add column if not exists name text;
alter table public.wash_prices add column if not exists sort_order integer not null default 0;

update public.wash_prices set
  name = coalesce(name, case category when 'full' then 'Full' when 'body' then 'Body' when 'interior' then 'Interior' when 'engine' then 'Engine' else initcap(replace(category, '_', ' ')) end),
  sort_order = case when sort_order <> 0 then sort_order else case category when 'full' then 1 when 'body' then 2 when 'interior' then 3 when 'engine' then 4 else 10 end end;

-- A new category gets its code from its name (kept even when renamed, so old washes still match).
create or replace function public.wash_prices_code()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_base text;
  v_code text;
  n integer := 1;
begin
  new.name := nullif(trim(coalesce(new.name, initcap(replace(new.category, '_', ' ')))), '');
  if new.name is null then
    raise exception 'A wash category needs a name' using errcode = '23502';
  end if;
  if tg_op = 'INSERT' and coalesce(trim(new.category), '') = '' then
    v_base := coalesce(nullif(trim(both '_' from regexp_replace(lower(new.name), '[^a-z0-9]+', '_', 'g')), ''), 'category');
    v_code := v_base;
    while exists (select 1 from public.wash_prices p where p.company_id = new.company_id and p.category = v_code) loop
      n := n + 1;
      v_code := v_base || '_' || n;
    end loop;
    new.category := v_code;
  end if;
  if tg_op = 'INSERT' and coalesce(new.sort_order, 0) = 0 then
    new.sort_order := coalesce((select max(p.sort_order) from public.wash_prices p where p.company_id = new.company_id), 0) + 1;
  end if;
  if tg_op = 'UPDATE' then
    new.category := old.category;
  end if;
  return new;
end;
$$;
drop trigger if exists wash_prices_code on public.wash_prices;
create trigger wash_prices_code before insert or update on public.wash_prices
  for each row execute function public.wash_prices_code();

-- The names of the categories washed, as they were on the day (lists, exports and reports).
alter table public.wash_requests add column if not exists category_names text[] not null default '{}';

create or replace function public.wash_requests_cost()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select coalesce(sum(p.price_tzs), 0) into new.cost_tzs
  from public.wash_prices p
  where p.company_id = new.company_id and p.deleted_at is null and p.category = any(new.categories);
  select coalesce(array_agg(coalesce(p.name, x.c) order by coalesce(p.sort_order, 999), x.ord), '{}')
    into new.category_names
  from unnest(new.categories) with ordinality as x(c, ord)
  left join public.wash_prices p on p.company_id = new.company_id and p.category = x.c;
  return new;
end;
$$;

-- Odometer: the vehicle's latest reading when the wash is recorded (and when the vehicle changes).
create or replace function public.wash_requests_odometer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.odometer_km is null) or (tg_op = 'UPDATE' and new.vehicle_id is distinct from old.vehicle_id) then
    select v.odometer_km into new.odometer_km from public.vehicles v where v.id = new.vehicle_id;
  end if;
  return new;
end;
$$;
drop trigger if exists wash_requests_odometer on public.wash_requests;
create trigger wash_requests_odometer before insert or update of vehicle_id on public.wash_requests
  for each row execute function public.wash_requests_odometer();

-- Washes so far: their category names.
update public.wash_requests w set category_names = x.names
from (
  select w2.id, coalesce(array_agg(coalesce(p.name, c.c) order by coalesce(p.sort_order, 999), c.ord), '{}') as names
  from public.wash_requests w2
  cross join lateral unnest(w2.categories) with ordinality as c(c, ord)
  left join public.wash_prices p on p.company_id = w2.company_id and p.category = c.c
  group by w2.id
) x
where x.id = w.id and w.category_names is distinct from x.names;

-- ---------------------------------------------------------------------------
-- (2) Service providers (car wash, garage, tyres, other), picked in the forms.
-- ---------------------------------------------------------------------------
create table if not exists public.service_providers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) > 0),
  service_type text not null default 'car_wash' check (service_type in ('car_wash', 'garage', 'tyres', 'other')),
  phone text,
  email text,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz
);
create index if not exists service_providers_company_idx on public.service_providers (company_id, service_type, name) where deleted_at is null;
drop trigger if exists service_providers_audit on public.service_providers;
create trigger service_providers_audit before insert or update on public.service_providers for each row execute function public.set_audit_fields();
grant all on public.service_providers to authenticated, service_role;

insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('service_providers', 'settings.company', null, null, false)
on conflict (table_name) do update set resource_key = excluded.resource_key;

-- Everyone in the company can pick a provider; the company settings editors keep the list.
alter table public.service_providers enable row level security;
drop policy if exists service_providers_select on public.service_providers;
create policy service_providers_select on public.service_providers for select to authenticated
  using (deleted_at is null and company_id = (select public.my_company_id()));
drop policy if exists service_providers_write on public.service_providers;
create policy service_providers_write on public.service_providers for all to authenticated
  using (company_id = (select public.my_company_id()) and (select public.has_permission('settings.company', 'edit')))
  with check (company_id = (select public.my_company_id()) and (select public.has_permission('settings.company', 'edit')));

-- Car wash providers typed so far join the list.
insert into public.service_providers (company_id, name, service_type)
select distinct on (w.company_id, lower(trim(w.service_provider))) w.company_id, trim(w.service_provider), 'car_wash'
from public.wash_requests w
where w.deleted_at is null and coalesce(trim(w.service_provider), '') <> ''
  and not exists (select 1 from public.service_providers s where s.company_id = w.company_id and lower(s.name) = lower(trim(w.service_provider)) and s.service_type = 'car_wash')
order by w.company_id, lower(trim(w.service_provider)), w.request_date desc;

-- ---------------------------------------------------------------------------
-- (3) Job cards: spare parts used on each line, with their cost. Total = labour + spare parts.
-- ---------------------------------------------------------------------------
alter table public.maintenance_cost_lines add column if not exists spare_parts text;
alter table public.maintenance_cost_lines add column if not exists parts_cost_tzs numeric(14,2);
alter table public.maintenance_cost_lines drop constraint if exists maintenance_cost_lines_parts_cost_check;
alter table public.maintenance_cost_lines add constraint maintenance_cost_lines_parts_cost_check check (parts_cost_tzs is null or parts_cost_tzs >= 0);

alter table public.maintenance_costs add column if not exists spare_parts text;
alter table public.maintenance_costs add column if not exists parts_cost_tzs numeric(14,2) not null default 0;
alter table public.maintenance_costs add column if not exists total_cost_tzs numeric(14,2)
  generated always as (coalesce(cost_tzs, 0) + coalesce(parts_cost_tzs, 0)) stored;

-- Lines -> the record's text, spare parts and their cost.
create or replace function public.maintenance_lines_text()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if tg_table_name = 'maintenance_work_order_lines' then
    v_id := coalesce(new.work_order_id, old.work_order_id);
    update public.maintenance_work_orders o set description = (
      select string_agg(l.description, E'\n' order by l.line_no) from public.maintenance_work_order_lines l
      where l.work_order_id = v_id and l.deleted_at is null) where o.id = v_id;
  elsif tg_table_name = 'maintenance_cost_lines' then
    v_id := coalesce(new.maintenance_cost_id, old.maintenance_cost_id);
    update public.maintenance_costs c set
      activities = x.txt,
      spare_parts = x.parts,
      parts_cost_tzs = x.parts_cost
    from (
      select string_agg(l.description, E'\n' order by l.line_no) as txt,
             string_agg(nullif(trim(l.spare_parts), ''), E'\n' order by l.line_no) as parts,
             round(coalesce(sum(l.parts_cost_tzs), 0), 2) as parts_cost
      from public.maintenance_cost_lines l
      where l.maintenance_cost_id = v_id and l.deleted_at is null
    ) x
    where c.id = v_id;
  else
    v_id := coalesce(new.spare_part_id, old.spare_part_id);
    update public.maintenance_spare_parts p set
      description = x.txt,
      quantity = coalesce(x.qty, p.quantity),
      cost_tzs = case when x.costed then x.total else p.cost_tzs end
    from (
      select string_agg(l.part || ' × ' || rtrim(to_char(l.quantity, 'FM999,999,990.99'), '.'), E'\n' order by l.line_no) as txt,
             nullif(sum(l.quantity), 0) as qty,
             bool_or(l.unit_cost_tzs is not null) as costed,
             round(coalesce(sum(l.quantity * coalesce(l.unit_cost_tzs, 0)), 0), 2) as total
      from public.maintenance_spare_part_lines l
      where l.spare_part_id = v_id and l.deleted_at is null
    ) x
    where p.id = v_id;
  end if;
  return null;
end;
$$;

-- Maintenance cost and Repair cost (per vehicle): the job card totals (labour + spare parts).
create or replace function public.vehicle_totals(p_kind text, p_from date default null, p_to date default null)
returns table (vehicle_id uuid, records bigint, trips numeric, km numeric, litres numeric, cost numeric, pending bigint, first_date date, last_date date)
language plpgsql stable security invoker set search_path = public as $$
begin
  if p_kind = 'km_log' then
    return query
      select l.vehicle_id, count(*), coalesce(sum(l.trip_count), 0)::numeric, coalesce(sum(l.total_km), 0)::numeric, 0::numeric, 0::numeric, 0::bigint, min(l.log_date), max(l.log_date)
      from public.km_logs l
      where l.deleted_at is null and (p_from is null or l.log_date >= p_from) and (p_to is null or l.log_date <= p_to)
      group by l.vehicle_id;
  elsif p_kind = 'fuel_requests' then
    return query
      select r.vehicle_id, count(*), 0::numeric, coalesce(sum(r.current_odometer - r.previous_odometer) filter (where r.current_odometer >= r.previous_odometer), 0)::numeric,
             coalesce(sum(coalesce(r.approved_l, r.fuel_required_l)), 0)::numeric, 0::numeric, count(*) filter (where r.status = 'submitted'), min(r.request_date), max(r.request_date)
      from public.fuel_requests r
      where r.deleted_at is null and (p_from is null or r.request_date >= p_from) and (p_to is null or r.request_date <= p_to)
      group by r.vehicle_id;
  elsif p_kind = 'fuel_issues' then
    -- trips holds the fuel consumed (the previous fills), litres the fuel filled.
    return query
      select i.vehicle_id, count(*), coalesce(sum(i.previous_filled_l), 0)::numeric, coalesce(sum(i.km_run), 0)::numeric, coalesce(sum(i.fuel_issued_l), 0)::numeric, coalesce(sum(i.total_cost_tzs), 0)::numeric, 0::bigint, min(i.issue_date), max(i.issue_date)
      from public.fuel_issues i
      where i.deleted_at is null and (p_from is null or i.issue_date >= p_from) and (p_to is null or i.issue_date <= p_to)
      group by i.vehicle_id;
  elsif p_kind = 'fuel_expenses' then
    return query
      select e.vehicle_id, count(*), 0::numeric, coalesce(sum(e.km_run), 0)::numeric, coalesce(sum(e.fuel_consumed_l), 0)::numeric, coalesce(sum(e.amount_tzs), 0)::numeric, 0::bigint, min(e.expense_date), max(e.expense_date)
      from public.fuel_expenses e
      where e.deleted_at is null and (p_from is null or e.expense_date >= p_from) and (p_to is null or e.expense_date <= p_to)
      group by e.vehicle_id;
  elsif p_kind in ('maintenance_costs', 'maintenance_only', 'repairs_only') then
    -- litres holds the maintenance part and trips the repair part of the cost (labour + spare parts).
    return query
      select c.vehicle_id, count(*), coalesce(sum(c.total_cost_tzs) filter (where c.work_type = 'repairs'), 0)::numeric, 0::numeric,
             coalesce(sum(c.total_cost_tzs) filter (where c.work_type = 'maintenance'), 0)::numeric, coalesce(sum(c.total_cost_tzs), 0)::numeric, 0::bigint, min(c.cost_date), max(c.cost_date)
      from public.maintenance_costs c
      where c.deleted_at is null and (p_from is null or c.cost_date >= p_from) and (p_to is null or c.cost_date <= p_to)
        and (p_kind = 'maintenance_costs' or (p_kind = 'maintenance_only' and c.work_type = 'maintenance') or (p_kind = 'repairs_only' and c.work_type = 'repairs'))
      group by c.vehicle_id;
  end if;
end;
$$;
grant execute on function public.vehicle_totals(text, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- (4) Incidents: when closed (days from the incident to closing).
-- ---------------------------------------------------------------------------
alter table public.incidents add column if not exists closed_at timestamptz;

create or replace function public.incidents_closed_at()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'closed' then
    if tg_op = 'INSERT' or old.status is distinct from 'closed' or new.closed_at is null then
      new.closed_at := coalesce(case when tg_op = 'UPDATE' and old.status = 'closed' then old.closed_at end, now());
    end if;
  else
    new.closed_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists incidents_closed_at on public.incidents;
create trigger incidents_closed_at before insert or update of status, closed_at on public.incidents
  for each row execute function public.incidents_closed_at();

-- Closed so far: the last time the record was changed.
update public.incidents set closed_at = coalesce(updated_at, created_at) where status = 'closed' and closed_at is null;

-- ---------------------------------------------------------------------------
-- (5) Fleet data reports: one row per vehicle and month.
-- ---------------------------------------------------------------------------
-- Km start and Km end of each vehicle's month, from every odometer reading recorded (trips, fuel,
-- tyres, washes, garage). Km start is the last reading before the month when there is one.
create or replace function public.fleet_month_km(p_from date, p_to date, p_vehicle uuid default null)
returns table (vehicle_id uuid, month date, km_start numeric, km_end numeric)
language sql stable security invoker set search_path = public as $$
  with readings as (
    select l.vehicle_id, l.log_date as d, t.km_start as km from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
      where t.deleted_at is null and l.deleted_at is null and l.log_date <= p_to
    union all
    select l.vehicle_id, l.log_date, t.km_end from public.km_log_trips t join public.km_logs l on l.id = t.km_log_id
      where t.deleted_at is null and l.deleted_at is null and l.log_date <= p_to
    union all
    select f.vehicle_id, f.expense_date, f.km_start from public.fuel_expenses f where f.deleted_at is null and f.expense_date <= p_to
    union all
    select f.vehicle_id, f.expense_date, f.km_end from public.fuel_expenses f where f.deleted_at is null and f.expense_date <= p_to
    union all
    select r.vehicle_id, r.request_date, r.odometer_km from public.tyre_requests r where r.deleted_at is null and r.request_date <= p_to
    union all
    select w.vehicle_id, w.request_date, w.odometer_km from public.wash_requests w where w.deleted_at is null and w.request_date <= p_to
    union all
    select c.vehicle_id, c.cost_date, c.km_in from public.maintenance_costs c where c.deleted_at is null and c.cost_date <= p_to
    union all
    select c.vehicle_id, c.cost_date, c.km_out from public.maintenance_costs c where c.deleted_at is null and c.cost_date <= p_to
  ),
  months as (
    select r.vehicle_id, date_trunc('month', r.d)::date as month, min(r.km) as lo, max(r.km) as hi
    from readings r
    where r.km is not null and r.km > 0 and (p_vehicle is null or r.vehicle_id = p_vehicle)
    group by 1, 2
  ),
  chained as (
    select m.*, max(m.hi) over (partition by m.vehicle_id order by m.month rows between unbounded preceding and 1 preceding) as before
    from months m
  )
  select c.vehicle_id, c.month,
         case when c.before is not null and c.before <= c.lo then c.before else c.lo end,
         greatest(c.hi, coalesce(c.before, c.hi))
  from chained c
  where c.month >= date_trunc('month', p_from)::date;
$$;

-- The costs of each vehicle's month, next to its kilometres.
create or replace function public.fleet_month_costs(p_from date, p_to date, p_vehicle uuid default null)
returns table (
  vehicle_id uuid, registration text, month date, km_start numeric, km_end numeric,
  fuel_records bigint, fuel_litres numeric, fuel_tzs numeric,
  job_cards bigint, labour_tzs numeric, spare_parts_tzs numeric, maintenance_tzs numeric, repair_tzs numeric,
  misc_tzs numeric, tyre_requests bigint, tyres bigint, tyres_tzs numeric, washes bigint, car_wash_tzs numeric
)
language sql stable security invoker set search_path = public as $$
  with x as (
    select f.vehicle_id, date_trunc('month', f.expense_date)::date as month,
           1 as fuel_n, f.fuel_consumed_l as fuel_l, f.amount_tzs as fuel_tzs,
           0 as jc_n, 0::numeric as labour, 0::numeric as parts, 0::numeric as pm, 0::numeric as cr, 0::numeric as misc,
           0 as tyre_n, 0 as tyre_q, 0::numeric as tyre_tzs, 0 as wash_n, 0::numeric as wash_tzs
      from public.fuel_expenses f
      where f.deleted_at is null and f.expense_date between p_from and p_to
    union all
    select c.vehicle_id, date_trunc('month', c.cost_date)::date, 0, 0, 0,
           1, coalesce(c.cost_tzs, 0), coalesce(c.parts_cost_tzs, 0),
           case when c.work_type = 'maintenance' then c.total_cost_tzs else 0 end,
           case when c.work_type = 'repairs' then c.total_cost_tzs else 0 end, 0, 0, 0, 0, 0, 0
      from public.maintenance_costs c
      where c.deleted_at is null and c.cost_date between p_from and p_to
    union all
    select m.vehicle_id, date_trunc('month', m.expense_date)::date, 0, 0, 0, 0, 0, 0, 0, 0, m.amount_tzs, 0, 0, 0, 0, 0
      from public.misc_expenses m
      where m.deleted_at is null and m.vehicle_id is not null and m.expense_date between p_from and p_to
    union all
    select t.vehicle_id, date_trunc('month', t.request_date)::date, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, t.quantity, t.total_cost_tzs, 0, 0
      from public.tyre_requests t
      where t.deleted_at is null and t.status in ('approved', 'completed') and t.request_date between p_from and p_to
    union all
    select w.vehicle_id, date_trunc('month', w.request_date)::date, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, w.cost_tzs
      from public.wash_requests w
      where w.deleted_at is null and w.status in ('approved', 'completed') and w.request_date between p_from and p_to
  ),
  costs as (
    select x.vehicle_id, x.month,
           sum(x.fuel_n)::bigint as fuel_n, sum(x.fuel_l) as fuel_l, sum(x.fuel_tzs) as fuel_tzs,
           sum(x.jc_n)::bigint as jc_n, sum(x.labour) as labour, sum(x.parts) as parts, sum(x.pm) as pm, sum(x.cr) as cr,
           sum(x.misc) as misc, sum(x.tyre_n)::bigint as tyre_n, sum(x.tyre_q)::bigint as tyre_q, sum(x.tyre_tzs) as tyre_tzs,
           sum(x.wash_n)::bigint as wash_n, sum(x.wash_tzs) as wash_tzs
    from x
    where p_vehicle is null or x.vehicle_id = p_vehicle
    group by 1, 2
  ),
  km as (
    select * from public.fleet_month_km(p_from, p_to, p_vehicle)
  )
  select v.id, v.registration, coalesce(c.month, k.month), k.km_start, k.km_end,
         coalesce(c.fuel_n, 0), coalesce(c.fuel_l, 0), coalesce(c.fuel_tzs, 0),
         coalesce(c.jc_n, 0), coalesce(c.labour, 0), coalesce(c.parts, 0), coalesce(c.pm, 0), coalesce(c.cr, 0),
         coalesce(c.misc, 0), coalesce(c.tyre_n, 0), coalesce(c.tyre_q, 0), coalesce(c.tyre_tzs, 0), coalesce(c.wash_n, 0), coalesce(c.wash_tzs, 0)
  from costs c
  full join km k on k.vehicle_id = c.vehicle_id and k.month = c.month
  join public.vehicles v on v.id = coalesce(c.vehicle_id, k.vehicle_id)
  where coalesce(c.month, k.month) between date_trunc('month', p_from)::date and p_to;
$$;

-- json (not jsonb) so each report keeps its columns in order.
drop function if exists public.generate_report(text, jsonb);
create function public.generate_report(p_type text, p_filters jsonb default '{}'::jsonb)
returns setof json language plpgsql stable security invoker set search_path = public as $$
declare
  d_from date := coalesce((p_filters ->> 'from')::date, (current_date - interval '12 months')::date);
  d_to date := coalesce((p_filters ->> 'to')::date, current_date);
  v_vehicle uuid := nullif(p_filters ->> 'vehicle_id', '')::uuid;
  v_driver uuid := nullif(p_filters ->> 'driver_id', '')::uuid;
  v_resource text;
begin
  v_resource := case p_type
    when 'fuel' then 'expenses.fuel'
    when 'fleet_cost' then 'expenses'
    when 'maintenance' then 'expenses.maintenance'
    when 'tyres' then 'expenses.tyres'
    when 'car_wash' then 'expenses.washing'
    when 'compliance' then 'fleet'
    when 'training' then 'expenses.trainings'
    when 'leave' then 'expenses.leave'
    when 'timesheet' then 'expenses.timesheet'
    when 'incidents' then 'expenses.safety'
    else null end;
  if v_resource is null then
    raise exception 'Unknown report type %', p_type using errcode = '22023';
  end if;
  if not public.has_permission(v_resource, 'view') then
    raise exception 'No access to this report' using errcode = '42501', hint = 'permission_denied';
  end if;

  if p_type in ('fuel', 'fleet_cost', 'maintenance', 'tyres', 'car_wash') then
    return query
      select case p_type
        when 'fuel' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'fuel_records', m.fuel_records, 'fuel_litres', m.fuel_litres, 'fuel_tzs', m.fuel_tzs,
          'km_per_l', case when m.fuel_litres > 0 then round((m.km_end - m.km_start) / m.fuel_litres, 2) end,
          'litres_per_100_km', case when m.km_end - m.km_start > 0 then round(m.fuel_litres / (m.km_end - m.km_start) * 100, 2) end,
          'fuel_cost_per_km', case when m.km_end - m.km_start > 0 then round(m.fuel_tzs / (m.km_end - m.km_start), 2) end)
        when 'maintenance' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'job_cards', m.job_cards, 'labour_tzs', m.labour_tzs, 'spare_parts_tzs', m.spare_parts_tzs,
          'maintenance_tzs', m.maintenance_tzs, 'repair_tzs', m.repair_tzs, 'total_tzs', m.maintenance_tzs + m.repair_tzs,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round((m.maintenance_tzs + m.repair_tzs) / (m.km_end - m.km_start), 2) end)
        when 'tyres' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'tyre_requests', m.tyre_requests, 'tyres', m.tyres, 'tyres_tzs', m.tyres_tzs,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round(m.tyres_tzs / (m.km_end - m.km_start), 2) end)
        when 'car_wash' then json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'washes', m.washes, 'car_wash_tzs', m.car_wash_tzs,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round(m.car_wash_tzs / (m.km_end - m.km_start), 2) end)
        else json_build_object(
          'month', m.month, 'vehicle', m.registration,
          'km_start', m.km_start, 'km_end', m.km_end, 'km_run', m.km_end - m.km_start, 'odometer_km', m.km_end,
          'fuel_litres', m.fuel_litres, 'fuel_tzs', m.fuel_tzs, 'maintenance_tzs', m.maintenance_tzs, 'repair_tzs', m.repair_tzs,
          'misc_tzs', m.misc_tzs, 'tyres_tzs', m.tyres_tzs, 'car_wash_tzs', m.car_wash_tzs,
          'total_tzs', m.fuel_tzs + m.maintenance_tzs + m.repair_tzs + m.misc_tzs + m.tyres_tzs + m.car_wash_tzs,
          'fuel_cost_per_km', case when m.km_end - m.km_start > 0 then round(m.fuel_tzs / (m.km_end - m.km_start), 2) end,
          'litres_per_100_km', case when m.km_end - m.km_start > 0 then round(m.fuel_litres / (m.km_end - m.km_start) * 100, 2) end,
          'cost_per_km', case when m.km_end - m.km_start > 0 then round((m.fuel_tzs + m.maintenance_tzs + m.repair_tzs + m.misc_tzs + m.tyres_tzs + m.car_wash_tzs) / (m.km_end - m.km_start), 2) end)
        end
      from public.fleet_month_costs(d_from, d_to, v_vehicle) m
      where case p_type
        when 'fuel' then m.fuel_records > 0
        when 'maintenance' then m.job_cards > 0
        when 'tyres' then m.tyre_requests > 0
        when 'car_wash' then m.washes > 0
        else m.fuel_records + m.job_cards + m.tyre_requests + m.washes > 0 or m.misc_tzs > 0 or m.km_end > m.km_start
        end
      order by m.month desc, m.registration;
  elsif p_type = 'compliance' then
    return query
      select json_build_object('type', r.reminder_type, 'title', r.title, 'due_date', r.due_date, 'due_km', r.due_km,
        'vehicle', v.registration, 'driver', d.full_name,
        'state', case when r.due_date is null then 'valid' when r.due_date < current_date then 'overdue'
                      when r.due_date <= current_date + 30 then 'due_soon' else 'valid' end)
      from public.reminders r left join public.vehicles v on v.id = r.vehicle_id left join public.drivers d on d.id = r.driver_id
      where r.deleted_at is null and r.status <> 'done' and (v_vehicle is null or r.vehicle_id = v_vehicle) and (v_driver is null or r.driver_id = v_driver)
      order by r.due_date nulls last;
  elsif p_type = 'training' then
    return query
      select json_build_object('driver', d.full_name, 'courses', t.courses, 'date_completed', t.date_completed, 'trainer', t.trainer,
        'cost_tzs', t.cost_tzs, 'refresher_date', t.refresher_date)
      from public.mandatory_trainings t join public.drivers d on d.id = t.driver_id
      where t.deleted_at is null and (v_driver is null or t.driver_id = v_driver)
        and (t.date_completed is null or t.date_completed between d_from and d_to)
      order by t.date_completed desc nulls last;
  elsif p_type = 'leave' then
    return query
      select json_build_object('employee', coalesce(d.full_name, p.full_name), 'category', c.name, 'from', l.date_from, 'to', l.date_to,
        'days', l.total_days, 'status', l.status)
      from public.leave_requests l left join public.drivers d on d.id = l.driver_id left join public.profiles p on p.id = l.employee_id
      left join public.leave_categories c on c.id = l.category_id
      where l.deleted_at is null and l.date_from between d_from and d_to and (v_driver is null or l.driver_id = v_driver)
      order by l.date_from desc;
  elsif p_type = 'timesheet' then
    return query
      select json_build_object('employee', t.employee_name, 'month', t.period_month, 'normal_hours', t.total_normal_hours,
        'overtime_hours', t.total_overtime_hours, 'status', t.status)
      from public.timesheets t
      where t.deleted_at is null and t.period_month between date_trunc('month', d_from)::date and d_to and (v_driver is null or t.driver_id = v_driver)
      order by t.period_month desc, t.employee_name;
  elsif p_type = 'incidents' then
    return query
      select json_build_object('occurred_at', i.occurred_at, 'region', i.region, 'district', i.district, 'road', i.road_name,
        'driver', i.driver_name, 'injuries', i.injuries_count, 'fatalities', i.fatalities_count, 'status', i.status,
        'closed_at', i.closed_at, 'days_to_close', case when i.closed_at is not null then greatest(i.closed_at::date - i.occurred_at::date, 0) end,
        'description', i.description)
      from public.incidents i
      where i.deleted_at is null and i.occurred_at::date between d_from and d_to and (v_driver is null or i.driver_id = v_driver)
      order by i.occurred_at desc;
  end if;
end;
$$;

-- Who may call what (the defaults of migration 62 already give these to signed-in users only).
revoke execute on function public.generate_report(text, jsonb) from public, anon;
grant execute on function public.generate_report(text, jsonb) to authenticated, service_role;
revoke execute on function public.fleet_month_km(date, date, uuid) from public, anon;
grant execute on function public.fleet_month_km(date, date, uuid) to authenticated, service_role;
revoke execute on function public.fleet_month_costs(date, date, uuid) from public, anon;
grant execute on function public.fleet_month_costs(date, date, uuid) to authenticated, service_role;
-- Trigger functions: run by the database only.
do $$
declare
  n text;
begin
  foreach n in array array['wash_prices_code', 'wash_requests_cost', 'wash_requests_odometer', 'incidents_closed_at', 'maintenance_lines_text'] loop
    execute format('revoke execute on function public.%I() from public, anon, authenticated', n);
    execute format('grant execute on function public.%I() to service_role', n);
  end loop;
end $$;
