-- Rental charges as the Excel calculators work them out: nothing is rounded on the way (daily cost,
-- daily rate, standby rate, cost per km), only the amounts kept (to the cent). Before, the daily cost
-- and rate were rounded first, so totals could be a cent or more off the workbook.
-- Rate cards: the same for the daily cost, daily rate and standby rate they show. Rentals and rate cards
-- already saved keep their figures (invoiced amounts do not move); they are worked out again when edited.
-- Re-runnable.

create or replace function public.vehicle_rentals_charges()
returns trigger language plpgsql set search_path = public as $$
declare
  v_markup numeric;
  v_daily_cost numeric;   -- monthly costs / billable days (not rounded)
  v_rate numeric;         -- daily rate (not rounded)
  v_standby_rate numeric; -- daily rate x standby factor (not rounded)
  v_cost_km numeric;      -- monthly costs / expected km (not rounded)
  v_rate_km numeric;      -- rate per km used (not rounded)
  v_rental numeric := 0;
  v_standby numeric := 0;
  v_fuel numeric := 0;
  v_profit numeric;
  v_subtotal numeric;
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

  if new.method = 'daily' then
    -- Daily Rental Calculator: B28 = B15/B18, B29 = B28*(1+B19), B30 = B29*B22, B31 = B29*B20,
    -- B32 = B30*B21, B33 = B23*B20, B38 = B31+B32-B28*(B20+B21).
    v_daily_cost := case when coalesce(new.billable_days, 0) > 0 then new.monthly_cost_tzs / new.billable_days end;
    v_rate := case when new.rate_from = 'costs' then coalesce(v_daily_cost, 0) * v_markup else coalesce(new.daily_rate_tzs, 0) end;
    v_standby_rate := v_rate * coalesce(new.standby_factor, 0);
    v_rental := v_rate * coalesce(new.rental_days, 0);
    v_standby := v_standby_rate * coalesce(new.standby_days, 0);
    v_fuel := new.fuel_per_day_tzs * coalesce(new.rental_days, 0);
    if v_daily_cost is not null then
      v_profit := v_rental + v_standby - v_daily_cost * (coalesce(new.rental_days, 0) + coalesce(new.standby_days, 0));
    end if;
    new.daily_cost_tzs := round(v_daily_cost, 2);
    if new.rate_from = 'costs' then
      new.daily_rate_tzs := round(v_rate, 2);
    end if;
    new.standby_rate_tzs := round(v_standby_rate, 2);
  else
    -- Rental Calculator: F = E-D, L = MAX(0,F-I) for Fixed + Excess else F, M = F*G, H+L*J or F*K.
    new.km_run := case when new.opening_km is not null and new.closing_km is not null then new.closing_km - new.opening_km end;
    v_cost_km := case when coalesce(new.expected_km, 0) > 0 and new.monthly_cost_tzs > 0 then new.monthly_cost_tzs / new.expected_km end;
    v_rate_km := case when new.method = 'cost_based' then coalesce(v_cost_km, 0) * v_markup else coalesce(new.rate_per_km_tzs, 0) end;
    new.billable_km := case when new.method = 'fixed_excess' then greatest(coalesce(new.km_run, 0) - coalesce(new.included_km, 0), 0) else coalesce(new.km_run, 0) end;
    v_rental := case new.method
      when 'fixed_excess' then coalesce(new.fixed_fee_tzs, 0) + new.billable_km * coalesce(new.excess_rate_tzs, 0)
      else new.billable_km * v_rate_km end;
    if v_cost_km is not null and new.km_run is not null then
      v_profit := v_rental - v_cost_km * new.km_run;
    end if;
    new.cost_per_km_tzs := round(v_cost_km, 2);
    if new.method = 'cost_based' then
      new.rate_per_km_tzs := round(v_rate_km, 2);
    end if;
  end if;

  -- B35 = SUM(B31:B34), B36 = B35*VAT, B37 = B35+B36: from the amounts before rounding.
  v_subtotal := v_rental + v_standby + v_fuel + coalesce(new.other_charges_tzs, 0);
  new.rental_charge_tzs := round(v_rental, 2);
  new.standby_charge_tzs := round(v_standby, 2);
  new.fuel_charge_tzs := round(v_fuel, 2);
  new.subtotal_tzs := round(v_subtotal, 2);
  new.vat_tzs := round(v_subtotal * coalesce(new.vat_pct, 0) / 100, 2);
  new.total_tzs := round(v_subtotal * (1 + coalesce(new.vat_pct, 0) / 100), 2);
  new.profit_tzs := round(v_profit, 2);
  return new;
end;
$$;
revoke execute on function public.vehicle_rentals_charges() from public, anon, authenticated;
grant execute on function public.vehicle_rentals_charges() to service_role;

create or replace function public.rental_rate_cards_calc()
returns trigger language plpgsql set search_path = public as $$
declare
  v_daily_cost numeric;
  v_rate numeric;
begin
  new.vehicle_type := trim(new.vehicle_type);
  new.notes := nullif(trim(coalesce(new.notes, '')), '');
  if not new.fuel_included then new.fuel_per_day_tzs := 0; end if;
  new.monthly_cost_tzs := new.cost_depreciation_tzs + new.cost_insurance_tzs + new.cost_licence_tzs + new.cost_maintenance_tzs
    + new.cost_tyres_tzs + new.cost_driver_tzs + new.cost_admin_tzs + new.cost_other_tzs;
  v_daily_cost := new.monthly_cost_tzs / new.billable_days;
  v_rate := case when new.rate_from = 'typed' then new.daily_rate_tzs else v_daily_cost * (1 + new.markup_pct / 100) end;
  new.daily_cost_tzs := round(v_daily_cost, 2);
  new.daily_rate_calc_tzs := round(v_rate, 2);
  new.standby_rate_tzs := round(coalesce(v_rate, 0) * new.standby_factor, 2);
  return new;
end;
$$;