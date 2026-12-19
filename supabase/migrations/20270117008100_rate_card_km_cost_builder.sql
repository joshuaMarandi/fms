-- Rate cards: the KM cost rate builder (sheet "Cost Rate Builder" of Vehicle_Rental_KM_Calculator.xlsx).
--   B12 Total monthly cost = SUM(depreciation, insurance, maintenance, tyres, licensing / administration,
--       fuel, driver, other)
--   B17 Cost per km = IFERROR(B12 / expected km per month, 0)
--   B19 Calculated rate per km = B17 * (1 + markup)
-- The KM only rate per km is either typed (as before) or this calculated rate (km_rate_from = 'costs').
-- Nothing is rounded on the way; the stored figures are rounded to the cent.

alter table public.rental_rate_cards
  add column if not exists km_cost_depreciation_tzs numeric(14,2) not null default 0 check (km_cost_depreciation_tzs >= 0),
  add column if not exists km_cost_insurance_tzs numeric(14,2) not null default 0 check (km_cost_insurance_tzs >= 0),
  add column if not exists km_cost_maintenance_tzs numeric(14,2) not null default 0 check (km_cost_maintenance_tzs >= 0),
  add column if not exists km_cost_tyres_tzs numeric(14,2) not null default 0 check (km_cost_tyres_tzs >= 0),
  add column if not exists km_cost_admin_tzs numeric(14,2) not null default 0 check (km_cost_admin_tzs >= 0),
  add column if not exists km_cost_fuel_tzs numeric(14,2) not null default 0 check (km_cost_fuel_tzs >= 0),
  add column if not exists km_cost_driver_tzs numeric(14,2) not null default 0 check (km_cost_driver_tzs >= 0),
  add column if not exists km_cost_other_tzs numeric(14,2) not null default 0 check (km_cost_other_tzs >= 0),
  add column if not exists km_expected_km numeric(12,1) not null default 3000 check (km_expected_km >= 0),
  add column if not exists km_markup_pct numeric(6,2) not null default 20 check (km_markup_pct >= 0),
  add column if not exists km_rate_from text not null default 'typed' check (km_rate_from in ('typed', 'costs')),
  add column if not exists km_monthly_cost_tzs numeric(14,2),
  add column if not exists km_cost_per_km_tzs numeric(14,2),
  add column if not exists km_rate_calc_tzs numeric(14,2);

create or replace function public.rental_rate_cards_calc()
returns trigger language plpgsql set search_path = public as $$
declare
  v_daily_cost numeric;
  v_rate numeric;
  v_km_cost numeric;
  v_km_rate numeric;
begin
  new.vehicle_type := trim(new.vehicle_type);
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  if not new.fuel_included then new.fuel_per_day_tzs := 0; end if;
  -- Daily (unchanged from 7900).
  new.monthly_cost_tzs := new.cost_depreciation_tzs + new.cost_insurance_tzs + new.cost_licence_tzs + new.cost_maintenance_tzs
    + new.cost_tyres_tzs + new.cost_driver_tzs + new.cost_admin_tzs + new.cost_other_tzs;
  v_daily_cost := new.monthly_cost_tzs / new.billable_days;
  v_rate := case when new.rate_from = 'typed' then new.daily_rate_tzs else v_daily_cost * (1 + new.markup_pct / 100) end;
  new.daily_cost_tzs := round(v_daily_cost, 2);
  new.daily_rate_calc_tzs := round(v_rate, 2);
  new.standby_rate_tzs := round(coalesce(v_rate, 0) * new.standby_factor, 2);
  -- KM cost rate builder.
  new.km_monthly_cost_tzs := new.km_cost_depreciation_tzs + new.km_cost_insurance_tzs + new.km_cost_maintenance_tzs + new.km_cost_tyres_tzs
    + new.km_cost_admin_tzs + new.km_cost_fuel_tzs + new.km_cost_driver_tzs + new.km_cost_other_tzs;
  v_km_cost := case when new.km_expected_km > 0 then new.km_monthly_cost_tzs / new.km_expected_km else 0 end;
  v_km_rate := v_km_cost * (1 + new.km_markup_pct / 100);
  new.km_cost_per_km_tzs := round(v_km_cost, 2);
  new.km_rate_calc_tzs := round(v_km_rate, 2);
  if new.km_rate_from = 'costs' then
    new.rate_per_km_tzs := round(v_km_rate, 2);
  end if;
  return new;
end;
$$;
