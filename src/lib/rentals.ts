/**
 * Vehicle rental charges, as the rental calculators work them out (the database works out the same on
 * save, in vehicle_rentals_charges):
 * - Daily: daily cost = monthly costs / billable days; daily rate = daily cost x (1 + markup) (or typed);
 *   standby rate = daily rate x standby factor; fuel per day x rental days when fuel is charged.
 *   Profit before tax = rental + standby charges - daily cost x (rental + standby days).
 * - KM only: km run x rate per km.
 * - Fixed + excess: fixed fee + max(0, km run - included km) x excess rate.
 * - Cost-based: km run x (monthly costs / expected km a month x (1 + markup)).
 * VAT is on the subtotal (charges + other charges).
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
  const method = ((v.method as string) || "daily") as RentalMethod;
  const daily = method === "daily";
  const markup = 1 + z(v.markup_pct) / 100;
  const monthlyCost = RENTAL_COSTS.reduce((s, k) => s + (daily && k === "cost_fuel_tzs" ? 0 : z(v[k])), 0);
  const out: RentalCharges = { monthlyCost, dailyCost: null, dailyRate: null, standbyRate: null, kmRun: null, billableKm: null, costPerKm: null, ratePerKm: null, rental: 0, standby: 0, fuel: 0, subtotal: 0, vat: 0, total: 0, profit: null };
  if (daily) {
    const days = z(v.billable_days);
    out.dailyCost = days > 0 ? r2(monthlyCost / days) : null;
    out.dailyRate = (v.rate_from ?? "costs") === "typed" ? num(v.daily_rate_tzs) : r2((out.dailyCost ?? 0) * markup);
    out.standbyRate = r2((out.dailyRate ?? 0) * (num(v.standby_factor) ?? 0.5));
    out.rental = r2((out.dailyRate ?? 0) * z(v.rental_days));
    out.standby = r2(out.standbyRate * z(v.standby_days));
    out.fuel = v.fuel_included ? r2(z(v.fuel_per_day_tzs) * z(v.rental_days)) : 0;
    if (out.dailyCost !== null) out.profit = r2(out.rental + out.standby - out.dailyCost * (z(v.rental_days) + z(v.standby_days)));
  } else {
    const open = num(v.opening_km);
    const close = num(v.closing_km);
    out.kmRun = open !== null && close !== null && close >= open ? close - open : null;
    const expected = z(v.expected_km);
    out.costPerKm = expected > 0 && monthlyCost > 0 ? r2(monthlyCost / expected) : null;
    out.ratePerKm = method === "cost_based" ? r2((out.costPerKm ?? 0) * markup) : num(v.rate_per_km_tzs);
    out.billableKm = method === "fixed_excess" ? Math.max(0, (out.kmRun ?? 0) - z(v.included_km)) : (out.kmRun ?? 0);
    out.rental = r2(method === "fixed_excess" ? z(v.fixed_fee_tzs) + out.billableKm * z(v.excess_rate_tzs) : out.billableKm * (out.ratePerKm ?? 0));
    if (out.costPerKm !== null && out.kmRun !== null) out.profit = r2(out.rental - out.costPerKm * out.kmRun);
  }
  out.subtotal = out.rental + out.standby + out.fuel + z(v.other_charges_tzs);
  out.vat = r2((out.subtotal * z(v.vat_pct)) / 100);
  out.total = out.subtotal + out.vat;
  return out;
}

/** Rental days from the dates (both days counted). */
export function daysBetween(from: unknown, to: unknown): number | undefined {
  if (typeof from !== "string" || typeof to !== "string" || !from || !to) return undefined;
  const d = Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86400000) + 1;
  return d > 0 ? d : undefined;
}
