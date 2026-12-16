-- Vehicle rentals: vehicles we hire from other companies.
-- (1) Rental settings (Fleet database > Vehicle rentals > Settings): the rental companies we hire from,
--     and one rate card per company and vehicle type (the vehicle types are typed there, not taken from
--     the fleet). A rate card holds the daily rental calculator (monthly costs, billable days, markup or a
--     typed daily rate, standby factor, fuel per day, VAT) and the KM rates (KM only: rate per km; Fixed +
--     excess: fixed fee, included km and excess rate per km).
-- (2) A rental is for a rental company and a vehicle type: its rates start from that rate card. The
--     vehicle is the company's, so its registration is typed (a vehicle in our fleet list may be picked
--     instead). Rentals are daily or km based (KM only or Fixed + excess); cost-based is no longer offered,
--     old cost-based rentals keep their figures.
-- Re-runnable.

-- ---------------------------------------------------------------------------
-- (1) Rental companies and rate cards
-- ---------------------------------------------------------------------------
create table if not exists public.rental_companies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null check (length(trim(name)) > 0),
  contact_person text,
  phone text,
  email text
);

create table if not exists public.rental_rate_cards (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  rental_company_id uuid not null references public.rental_companies(id),
  vehicle_type text not null check (length(trim(vehicle_type)) > 0),
  -- Daily rental calculator: monthly costs of the vehicle (TZS), fuel never among them.
  cost_depreciation_tzs numeric(14,2) not null default 0,
  cost_insurance_tzs numeric(14,2) not null default 0,
  cost_licence_tzs numeric(14,2) not null default 0,
  cost_maintenance_tzs numeric(14,2) not null default 0,
  cost_tyres_tzs numeric(14,2) not null default 0,
  cost_driver_tzs numeric(14,2) not null default 0,
  cost_admin_tzs numeric(14,2) not null default 0,
  cost_other_tzs numeric(14,2) not null default 0,
  billable_days numeric(6,2) not null default 22 check (billable_days > 0),
  markup_pct numeric(6,2) not null default 20 check (markup_pct >= 0),
  rate_from text not null default 'costs' check (rate_from in ('costs', 'typed')),
  daily_rate_tzs numeric(14,2) check (daily_rate_tzs is null or daily_rate_tzs >= 0),
  standby_factor numeric(6,3) not null default 0.5 check (standby_factor between 0 and 1),
  fuel_included boolean not null default false,
  fuel_per_day_tzs numeric(14,2) not null default 0 check (fuel_per_day_tzs >= 0),
  daily_vat_pct numeric(6,2) not null default 0 check (daily_vat_pct between 0 and 100),
  -- Worked out on save (the same as the calculator shows).
  monthly_cost_tzs numeric(14,2),
  daily_cost_tzs numeric(14,2),
  daily_rate_calc_tzs numeric(14,2),
  standby_rate_tzs numeric(14,2),
  -- KM rates
  km_method text not null default 'km_only' check (km_method in ('km_only', 'fixed_excess')),
  rate_per_km_tzs numeric(14,2) check (rate_per_km_tzs is null or rate_per_km_tzs >= 0),
  fixed_fee_tzs numeric(14,2) check (fixed_fee_tzs is null or fixed_fee_tzs >= 0),
  included_km numeric(12,1) check (included_km is null or included_km >= 0),
  excess_rate_tzs numeric(14,2) check (excess_rate_tzs is null or excess_rate_tzs >= 0),
  km_vat_pct numeric(6,2) not null default 0 check (km_vat_pct between 0 and 100),
  notes text
);

do $$
declare
  t text;
begin
  foreach t in array array['rental_companies', 'rental_rate_cards'] loop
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
create unique index if not exists rental_companies_name_uq on public.rental_companies (company_id, lower(trim(name))) where deleted_at is null;
create unique index if not exists rental_rate_cards_type_uq on public.rental_rate_cards (rental_company_id, lower(trim(vehicle_type))) where deleted_at is null;

-- Seen by anyone with Vehicle rentals; changed by those who may edit rentals.
do $$
declare
  t text;
begin
  foreach t in array array['rental_companies', 'rental_rate_cards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (deleted_at is null and company_id = public.my_company_id() and public.has_permission(''fleet.rentals'', ''view''))', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format('create policy %I on public.%I for all to authenticated using (company_id = public.my_company_id() and public.has_permission(''fleet.rentals'', ''edit'')) with check (company_id = public.my_company_id() and public.has_permission(''fleet.rentals'', ''edit''))', t || '_write', t);
  end loop;
end $$;

insert into public.table_resources (table_name, resource_key, parent_table, parent_fk, is_request) values
  ('rental_companies', 'fleet.rentals', null, null, false),
  ('rental_rate_cards', 'fleet.rentals', null, null, false)
on conflict (table_name) do update set resource_key = excluded.resource_key;

-- The calculator's figures on every save.
create or replace function public.rental_rate_cards_calc()
returns trigger language plpgsql set search_path = public as $$
begin
  new.vehicle_type := trim(new.vehicle_type);
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  if not new.fuel_included then new.fuel_per_day_tzs := 0; end if;
  new.monthly_cost_tzs := new.cost_depreciation_tzs + new.cost_insurance_tzs + new.cost_licence_tzs + new.cost_maintenance_tzs
    + new.cost_tyres_tzs + new.cost_driver_tzs + new.cost_admin_tzs + new.cost_other_tzs;
  new.daily_cost_tzs := round(new.monthly_cost_tzs / new.billable_days, 2);
  new.daily_rate_calc_tzs := case when new.rate_from = 'typed' then new.daily_rate_tzs
    else round(new.daily_cost_tzs * (1 + new.markup_pct / 100), 2) end;
  new.standby_rate_tzs := round(coalesce(new.daily_rate_calc_tzs, 0) * new.standby_factor, 2);
  return new;
end;
$$;
drop trigger if exists rental_rate_cards_calc on public.rental_rate_cards;
create trigger rental_rate_cards_calc before insert or update on public.rental_rate_cards
  for each row execute function public.rental_rate_cards_calc();

-- A company with rate cards (or rentals) is not deleted: its cards and rentals would lose their name.
create or replace function public.rental_companies_in_use()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    if exists (select 1 from public.vehicle_rentals r where r.rental_company_id = old.id and r.deleted_at is null) then
      raise exception '% has rentals, so it cannot be deleted.', old.name using errcode = '23503', hint = 'rental_company_in_use';
    end if;
    -- Its rate cards go with it.
    update public.rental_rate_cards set deleted_at = new.deleted_at where rental_company_id = old.id and deleted_at is null;
  end if;
  new.name := trim(new.name);
  return new;
end;
$$;
drop trigger if exists rental_companies_in_use on public.rental_companies;
create trigger rental_companies_in_use before update on public.rental_companies
  for each row execute function public.rental_companies_in_use();

-- ---------------------------------------------------------------------------
-- (2) Rentals: rental company, vehicle type, registration
-- ---------------------------------------------------------------------------
alter table public.vehicle_rentals
  add column if not exists rental_company_id uuid references public.rental_companies(id),
  add column if not exists rate_card_id uuid references public.rental_rate_cards(id),
  add column if not exists vehicle_type text,
  add column if not exists registration text;
alter table public.vehicle_rentals alter column vehicle_id drop not null;
create index if not exists vehicle_rentals_company_idx on public.vehicle_rentals (rental_company_id, date_from desc) where deleted_at is null;

-- Rentals from before: the registration of their vehicle, the company from the name typed.
update public.vehicle_rentals r set registration = v.registration
from public.vehicles v where v.id = r.vehicle_id and r.registration is null;
insert into public.rental_companies (company_id, name)
select distinct r.company_id, trim(r.customer) from public.vehicle_rentals r
where r.rental_company_id is null and trim(coalesce(r.customer, '')) <> '' and r.deleted_at is null
  and not exists (select 1 from public.rental_companies c where c.company_id = r.company_id and lower(c.name) = lower(trim(r.customer)) and c.deleted_at is null);
update public.vehicle_rentals r set rental_company_id = c.id
from public.rental_companies c
where r.rental_company_id is null and c.company_id = r.company_id and lower(c.name) = lower(trim(r.customer)) and c.deleted_at is null;

create or replace function public.vehicle_rentals_company()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_card public.rental_rate_cards;
begin
  -- Cost-based is no longer offered (old records keep it).
  if new.method = 'cost_based' and (tg_op = 'INSERT' or old.method is distinct from 'cost_based') then
    raise exception 'Rentals are daily, KM only or Fixed + excess.' using errcode = '22023';
  end if;
  if new.rental_company_id is not null then
    select name into new.customer from public.rental_companies where id = new.rental_company_id and company_id = new.company_id;
    if new.customer is null then
      raise exception 'Unknown rental company' using errcode = '22023';
    end if;
  elsif tg_op = 'INSERT' then
    raise exception 'Choose the rental company.' using errcode = '23502';
  end if;
  new.vehicle_type := nullif(trim(coalesce(new.vehicle_type, '')), '');
  -- The rate card of this company and vehicle type (its rates were filled in on the form).
  select * into v_card from public.rental_rate_cards
  where rental_company_id = new.rental_company_id and lower(vehicle_type) = lower(new.vehicle_type) and deleted_at is null limit 1;
  new.rate_card_id := v_card.id;
  if new.vehicle_id is not null and nullif(trim(coalesce(new.registration, '')), '') is null then
    select registration into new.registration from public.vehicles where id = new.vehicle_id;
  end if;
  new.registration := upper(nullif(regexp_replace(trim(coalesce(new.registration, '')), '\s+', ' ', 'g'), ''));
  if new.registration is null then
    raise exception 'Enter the registration of the rented vehicle.' using errcode = '23502';
  end if;
  return new;
end;
$$;
revoke execute on function public.vehicle_rentals_company() from public, anon, authenticated;
-- Runs before vehicle_rentals_charges (trigger names in order).
drop trigger if exists vehicle_rentals_company on public.vehicle_rentals;
create trigger vehicle_rentals_company before insert or update on public.vehicle_rentals
  for each row execute function public.vehicle_rentals_company();
