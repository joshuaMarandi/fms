/**
 * Vehicle rental charges, as the rental calculators work them out (the database works out the same on
 * save, in vehicle_rentals_charges):
 * - Daily: daily cost = monthly costs / billable days; daily rate = daily cost x (1 + markup) (or typed);
 *   standby rate = daily rate x standby factor; fuel per day x rental days when fuel is charged.
 *   Profit before tax = rental + standby charges - daily cost x (rental + standby days).
 * - KM only: km run x rate per km.
 * - Fixed + excess: fixed fee + max(0, km run - included km) x excess rate.
 * - Cost-based: km run x (monthly costs / expected km a month x (1 + markup)).
 * VAT is on the subtotal (charges + other charges). As in the workbooks, nothing is rounded on the way:
 * only the figures returned are rounded to the cent (tests/rentals-excel.test.ts checks them against Excel).
 */

export const RENTAL_METHODS = ["daily", "km_only", "fixed_excess", "cost_based"] as const;
export type RentalMethod = (typeof RENTAL_METHODS)[number];

/** The monthly cost items (fuel only for km rentals: on daily rentals it is charged per day). */
export const RENTAL_COSTS = ["cost_depreciation_tzs", "cost_insurance_tzs", "cost_licence_tzs", "cost_maintenance_tzs", "cost_tyres_tzs", "cost_driver_tzs", "cost_admin_tzs", "cost_fuel_tzs", "cost_other_tzs"] as const;

const num = (v: unknown) => (v === "" || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
const z = (v: unknown) => num(v) ?? 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

export type RentalCharges = {
  monthlyCost: number;
  dailyCost: number | null;
  dailyRate: number | null;
  standbyRate: number | null;
  kmRun: number | null;
  billableKm: number | null;
  costPerKm: number | null;
  ratePerKm: number | null;
  rental: number;
  standby: number;
  fuel: number;
  subtotal: number;
  vat: number;
  total: number;
  profit: number | null;
};

export function rentalCharges(v: Record<string, unknown>): RentalCharges {
  // The workbooks' arithmetic: nothing is rounded on the way, only the amounts shown (to the cent).
  const method = ((v.method as string) || "daily") as RentalMethod;
  const daily = method === "daily";
  const markup = 1 + z(v.markup_pct) / 100;
  const monthlyCost = RENTAL_COSTS.reduce((s, k) => s + (daily && k === "cost_fuel_tzs" ? 0 : z(v[k])), 0);
  let dailyCost: number | null = null;
  let dailyRate: number | null = null;
  let standbyRate: number | null = null;
  let kmRun: number | null = null;
  let billableKm: number | null = null;
  let costPerKm: number | null = null;
  let ratePerKm: number | null = null;
  let rental = 0;
  let standby = 0;
  let fuel = 0;
  let profit: number | null = null;
  if (daily) {
    // Daily Rental Calculator: B28 = B15/B18, B29 = B28*(1+B19), B30 = B29*B22, B31 = B29*B20,
    // B32 = B30*B21, B33 = B23*B20 (0 in the workbook without fuel), B38 = B31+B32-B28*(B20+B21).
    const days = z(v.billable_days);
    dailyCost = days > 0 ? monthlyCost / days : null;
    dailyRate = (v.rate_from ?? "costs") === "typed" ? num(v.daily_rate_tzs) : (dailyCost ?? 0) * markup;
    standbyRate = (dailyRate ?? 0) * (num(v.standby_factor) ?? 0.5);
    rental = (dailyRate ?? 0) * z(v.rental_days);
    standby = standbyRate * z(v.standby_days);
    fuel = v.fuel_included ? z(v.fuel_per_day_tzs) * z(v.rental_days) : 0;
    if (dailyCost !== null) profit = rental + standby - dailyCost * (z(v.rental_days) + z(v.standby_days));
  } else {
    // Rental Calculator: F = E-D (blank when E<D), L = MAX(0,F-I) for Fixed + Excess else F,
    // M = F*G (KM only), H+L*J (Fixed + Excess), F*K (Cost-based, K = monthly costs / expected km x (1+markup)).
    const open = num(v.opening_km);
    const close = num(v.closing_km);
    kmRun = open !== null && close !== null && close >= open ? close - open : null;
    const expected = z(v.expected_km);
    costPerKm = expected > 0 && monthlyCost > 0 ? monthlyCost / expected : null;
    ratePerKm = method === "cost_based" ? (costPerKm ?? 0) * markup : num(v.rate_per_km_tzs);
    billableKm = method === "fixed_excess" ? Math.max(0, (kmRun ?? 0) - z(v.included_km)) : (kmRun ?? 0);
    rental = method === "fixed_excess" ? z(v.fixed_fee_tzs) + billableKm * z(v.excess_rate_tzs) : billableKm * (ratePerKm ?? 0);
    if (costPerKm !== null && kmRun !== null) profit = rental - costPerKm * kmRun;
  }
  // B35 = SUM(B31:B34), B36 = B35*VAT, B37 = B35+B36.
  const subtotal = rental + standby + fuel + z(v.other_charges_tzs);
  const vat = (subtotal * z(v.vat_pct)) / 100;
  const r = (x: number | null) => (x === null ? null : r2(x));
  return {
    monthlyCost: r2(monthlyCost),
    dailyCost: r(dailyCost),
    dailyRate: r(dailyRate),
    standbyRate: r(standbyRate),
    kmRun,
    billableKm,
    costPerKm: r(costPerKm),
    ratePerKm: r(ratePerKm),
    rental: r2(rental),
    standby: r2(standby),
    fuel: r2(fuel),
    subtotal: r2(subtotal),
    vat: r2(vat),
    total: r2(subtotal + vat),
    profit: r(profit),
  };
}

/** The KM cost rate builder's cost items (sheet "Cost Rate Builder", rows 4 to 11). */
export const KM_BUILDER_COSTS = ["km_cost_depreciation_tzs", "km_cost_insurance_tzs", "km_cost_maintenance_tzs", "km_cost_tyres_tzs", "km_cost_admin_tzs", "km_cost_fuel_tzs", "km_cost_driver_tzs", "km_cost_other_tzs"] as const;

/**
 * Cost Rate Builder: B12 = SUM(B4:B11), B17 = IFERROR(B12/B14, 0), B19 = B17*(1+B15).
 * Nothing rounded on the way; the figures returned are rounded to the cent.
 */
export function kmCostRate(v: Record<string, unknown>): { monthlyCost: number; costPerKm: number; ratePerKm: number } {
  const monthly = KM_BUILDER_COSTS.reduce((s, k) => s + z(v[k]), 0);
  const expected = z(v.km_expected_km);
  const perKm = expected > 0 ? monthly / expected : 0;
  return { monthlyCost: r2(monthly), costPerKm: r2(perKm), ratePerKm: r2(perKm * (1 + z(v.km_markup_pct) / 100)) };
}

/** Rental days from the dates (both days counted). */
export function daysBetween(from: unknown, to: unknown): number | undefined {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to) return undefined;
  const d = Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000) + 1;
  return d > 0 ? d : undefined;
}
