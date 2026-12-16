import type { Field, FormComputeContext, Option } from "@/lib/forms/schema";
import type { ColumnSpec, ModuleDef } from "./types";
import { daysBetween, rentalCharges } from "@/lib/rentals";
import { t } from "@/i18n";

/**
 * Vehicle rentals (Fleet database): vehicles we hire from other companies, from the rental calculators.
 * Daily rentals (Vehicle_Daily_Rental_Calculator: the rental log) and km rentals (Vehicle_Rental_KM_Calculator:
 * KM only or Fixed + excess) are two lists of the same records. A rental is for a rental company and a vehicle
 * type: its rates start from that rate card (Vehicle rentals > Settings) and can be changed on the rental.
 */

export const KM_METHODS: Option[] = [
  { value: "km_only", label: "rentals.method.km_only", hint: "rentals.method.km_only_hint" },
  { value: "fixed_excess", label: "rentals.method.fixed_excess", hint: "rentals.method.fixed_excess_hint" },
];
/** Old records may still be cost-based (no longer offered). */
const ALL_METHODS: Option[] = [{ value: "daily", label: "rentals.method.daily" }, ...KM_METHODS, { value: "cost_based", label: "rentals.method.cost_based" }];
const RATE_FROM: Option[] = [
  { value: "costs", label: "rentals.rate_from.costs" },
  { value: "typed", label: "rentals.rate_from.typed" },
];

const tzs = (name: string, label: string, extra: Partial<Field> = {}): Field => ({ name, label, control: "number", min: 0, unit: "TZS", ...extra }) as Field;
const charge = (name: string, label: string, pick: (c: ReturnType<typeof rentalCharges>) => number | null, extra: Partial<Field> = {}): Field =>
  ({ name, label, control: "auto", format: "tzs", compute: (v: Record<string, unknown>) => pick(rentalCharges(v)), ...extra }) as Field;

/** The rate card of the rental company and vehicle type chosen. */
const cardOf = (v: Record<string, unknown>, ctx: FormComputeContext) =>
  (ctx.options.rental_rate_cards ?? []).find((c) => c.rental_company_id === v.rental_company_id && String(c.vehicle_type).toLowerCase() === String(v.vehicle_type ?? "").toLowerCase());
/** New rental: the field takes the rate card's value when the company or vehicle type is chosen. */
const fromCard = (cardField: string) => ({
  deps: ["rental_company_id", "vehicle_type"],
  compute: (v: Record<string, unknown>, ctx: FormComputeContext) => {
    const c = cardOf(v, ctx);
    if (!c) return undefined;
    const x = c[cardField];
    return x === null || x === undefined ? "" : x;
  },
});

const bookingFields: Field[] = [
  { name: "booking_ref", label: "rentals.booking_ref", control: "text" },
  { name: "rental_company_id", label: "rentals.rental_company", control: "select", source: "rental_companies", required: true, description: "rentals.rental_company_hint" },
  {
    name: "vehicle_type",
    label: "rentals.vehicle_type",
    control: "select",
    source: "rental_rate_cards",
    required: true,
    description: "rentals.vehicle_type_hint",
    sourceFilter: (o, v) => o.rental_company_id === v.rental_company_id,
  },
  { name: "registration", label: "rentals.registration", control: "text", required: true, placeholder: "T 123 ABC" },
  { name: "date_from", label: "rentals.date_from", control: "date", required: true },
  { name: "date_to", label: "rentals.date_to", control: "date" },
];

const closingFields: Field[] = [
  { name: "notes", label: "common.notes", control: "textarea" },
  { name: "documents", label: "common.documents", control: "file", bucket: "forms", multiple: true, labels: ["rentals.doc.contract", "rentals.doc.invoice"] },
];

const COMPANY_COL: ColumnSpec = { key: "customer", header: "rentals.rental_company" };
const select = "*";

export const rentalsDaily: ModuleDef = {
  key: "fleet.rentals.daily",
  path: "/fleet/rentals/daily",
  resource: "fleet.rentals",
  table: "vehicle_rentals",
  title: "rentals.daily.title",
  description: "rentals.daily.description",
  newLabel: "rentals.daily.new",
  exportName: "daily-rentals",
  optionSources: ["rental_companies", "rental_rate_cards"],
  fixed: { method: "daily" },
  defaults: { rate_from: "costs", fuel_included: false, billable_days: 22, markup_pct: 20, standby_days: 0, standby_factor: 0.5, fuel_per_day_tzs: 0, other_charges_tzs: 0, vat_pct: 0 },
  titleOf: (r) => `${r.registration ?? ""} ${r.customer ?? ""}`.trim(),
  schema: {
    table: "vehicle_rentals",
    resource: "fleet.rentals",
    sections: [
      { title: "rentals.section.booking", fields: bookingFields },
      {
        title: "rentals.section.daily_rates",
        description: "rentals.section.daily_rates_hint",
        fields: [
          { name: "rate_from", label: "rentals.rate_from", control: "radio", inline: true, options: RATE_FROM, required: true, prefill: fromCard("rate_from") },
          tzs("daily_rate_tzs", "rentals.daily_rate", { showWhen: { field: "rate_from", equals: "typed" }, prefill: fromCard("daily_rate_tzs") }),
          charge("daily_rate_calc", "rentals.daily_rate_used", (c) => c.dailyRate),
          { name: "standby_factor", label: "rentals.standby_factor", control: "number", min: 0, max: 1, step: 0.05, description: "rentals.standby_factor_hint", prefill: fromCard("standby_factor") },
          charge("standby_rate", "rentals.standby_rate", (c) => c.standbyRate),
          { name: "fuel_included", label: "rentals.fuel_included", control: "switch", description: "rentals.fuel_included_hint", prefill: fromCard("fuel_included") },
          tzs("fuel_per_day_tzs", "rentals.fuel_per_day", { showWhen: { field: "fuel_included", equals: true }, prefill: fromCard("fuel_per_day_tzs") }),
          { name: "vat_pct", label: "rentals.vat_pct", control: "number", min: 0, max: 100, step: 0.1, unit: "%", prefill: fromCard("daily_vat_pct") },
        ],
      },
      {
        title: "rentals.section.costs",
        description: "rentals.section.costs_hint",
        collapsible: true,
        defaultOpen: false,
        fields: [
          tzs("cost_depreciation_tzs", "rentals.cost.depreciation", { prefill: fromCard("cost_depreciation_tzs") }),
          tzs("cost_insurance_tzs", "rentals.cost.insurance", { prefill: fromCard("cost_insurance_tzs") }),
          tzs("cost_licence_tzs", "rentals.cost.licence", { prefill: fromCard("cost_licence_tzs") }),
          tzs("cost_maintenance_tzs", "rentals.cost.maintenance", { prefill: fromCard("cost_maintenance_tzs") }),
          tzs("cost_tyres_tzs", "rentals.cost.tyres", { prefill: fromCard("cost_tyres_tzs") }),
          tzs("cost_driver_tzs", "rentals.cost.driver", { prefill: fromCard("cost_driver_tzs") }),
          tzs("cost_admin_tzs", "rentals.cost.admin", { prefill: fromCard("cost_admin_tzs") }),
          tzs("cost_other_tzs", "rentals.cost.other", { prefill: fromCard("cost_other_tzs") }),
          { name: "monthly_cost", label: "rentals.monthly_cost", control: "auto", format: "tzs", compute: (v) => rentalCharges(v).monthlyCost },
          { name: "billable_days", label: "rentals.billable_days", control: "number", min: 0, step: 0.5, description: "rentals.billable_days_hint", prefill: fromCard("billable_days") },
          { name: "markup_pct", label: "rentals.markup_pct", control: "number", min: 0, step: 0.1, unit: "%", description: "rentals.markup_hint", prefill: fromCard("markup_pct") },
          charge("daily_cost", "rentals.daily_cost", (c) => c.dailyCost),
        ],
      },
      {
        title: "rentals.section.days",
        fields: [
          { name: "rental_days", label: "rentals.rental_days", control: "number", min: 0, step: 0.5, required: true, prefill: { deps: ["date_from", "date_to"], compute: (v) => daysBetween(v.date_from, v.date_to) } },
          { name: "standby_days", label: "rentals.standby_days", control: "number", min: 0, step: 0.5 },
          tzs("other_charges_tzs", "rentals.other_charges"),
        ],
      },
      {
        title: "rentals.section.charges",
        fields: [
          charge("rental_charge", "rentals.rental_charge", (c) => c.rental),
          charge("standby_charge", "rentals.standby_charge", (c) => c.standby),
          charge("fuel_charge", "rentals.fuel_charge", (c) => c.fuel, { showWhen: { field: "fuel_included", equals: true } }),
          charge("subtotal", "rentals.subtotal", (c) => c.subtotal),
          charge("vat", "rentals.vat", (c) => c.vat),
          charge("total", "rentals.total", (c) => c.total),
          ...closingFields,
        ],
      },
    ],
  },
  // The rental log of the daily calculator.
  list: {
    select,
    orderBy: { column: "date_from", ascending: false },
    in: { method: ["daily"] },
    searchKeys: ["registration", "customer", "vehicle_type", "booking_ref"],
    totals: ["other_charges_tzs", "subtotal_tzs", "vat_tzs", "total_tzs"],
    columns: [
      { key: "booking_ref", header: "rentals.booking_ref" },
      { key: "registration", header: "rentals.registration" },
      { key: "vehicle_type", header: "rentals.vehicle_type" },
      COMPANY_COL,
      { key: "date_from", header: "rentals.date_from", type: "date" },
      { key: "date_to", header: "rentals.date_to", type: "date" },
      { key: "rental_days", header: "rentals.rental_days", type: "number", digits: 1 },
      { key: "standby_days", header: "rentals.standby_days", type: "number", digits: 1 },
      { key: "daily_rate_tzs", header: "rentals.daily_rate", type: "tzs" },
      { key: "standby_rate_tzs", header: "rentals.standby_rate", type: "tzs" },
      { key: "fuel_per_day_tzs", header: "rentals.fuel_per_day", type: "tzs" },
      { key: "other_charges_tzs", header: "rentals.other_charges", type: "tzs" },
      { key: "subtotal_tzs", header: "rentals.total_excl_vat", type: "tzs" },
      { key: "vat_tzs", header: "rentals.vat", type: "tzs" },
      { key: "total_tzs", header: "rentals.total", type: "tzs" },
    ],
  },
};

/** "Dec 2026", or "Nov – Dec 2026" over two months (the Period of the KM calculator). */
function period(from: unknown, to: unknown): string {
  const f = typeof from === "string" && from ? new Date(`${from}T00:00:00Z`) : null;
  if (!f) return "";
  const tt = typeof to === "string" && to ? new Date(`${to}T00:00:00Z`) : f;
  const m = (d: Date, year: boolean) => d.toLocaleDateString("en-GB", { month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  if (f.getUTCFullYear() === tt.getUTCFullYear() && f.getUTCMonth() === tt.getUTCMonth()) return m(f, true);
  return f.getUTCFullYear() === tt.getUTCFullYear() ? `${m(f, false)} – ${m(tt, true)}` : `${m(f, true)} – ${m(tt, true)}`;
}

/** The Status column of the KM calculator. */
function kmStatus(r: Record<string, unknown>): string {
  const open = r.opening_km;
  const close = r.closing_km;
  const has = (x: unknown) => x !== null && x !== undefined && x !== "";
  if (!has(open) && !has(close)) return "";
  if (!has(open) || !has(close) || Number(close) < Number(open)) return t("rentals.status.check_odometer");
  if (r.method === "km_only" && !has(r.rate_per_km_tzs)) return t("rentals.status.enter_rate");
  if (r.method === "fixed_excess" && (!has(r.fixed_fee_tzs) || !has(r.included_km) || !has(r.excess_rate_tzs))) return t("rentals.status.enter_terms");
  return t("rentals.status.ok");
}

export const rentalsKm: ModuleDef = {
  key: "fleet.rentals.km",
  path: "/fleet/rentals/km",
  resource: "fleet.rentals",
  table: "vehicle_rentals",
  title: "rentals.km.title",
  description: "rentals.km.description",
  newLabel: "rentals.km.new",
  exportName: "km-rentals",
  optionSources: ["rental_companies", "rental_rate_cards"],
  defaults: { method: "km_only", other_charges_tzs: 0, vat_pct: 0 },
  titleOf: (r) => `${r.registration ?? ""} ${r.customer ?? ""}`.trim(),
  schema: {
    table: "vehicle_rentals",
    resource: "fleet.rentals",
    sections: [
      {
        title: "rentals.section.booking",
        fields: [...bookingFields, { name: "method", label: "rentals.method", control: "radio", options: KM_METHODS, required: true, prefill: fromCard("km_method") }],
      },
      {
        title: "rentals.section.km",
        description: "rentals.section.km_hint",
        fields: [
          { name: "opening_km", label: "rentals.opening_km", control: "number", min: 0, unit: "km", required: true },
          { name: "closing_km", label: "rentals.closing_km", control: "number", min: 0, unit: "km" },
          { name: "km_run", label: "rentals.km_run", control: "auto", format: "km", compute: (v) => rentalCharges(v).kmRun },
          tzs("rate_per_km_tzs", "rentals.rate_per_km", { showWhen: { field: "method", equals: "km_only" }, prefill: fromCard("rate_per_km_tzs") }),
          tzs("fixed_fee_tzs", "rentals.fixed_fee", { showWhen: { field: "method", equals: "fixed_excess" }, prefill: fromCard("fixed_fee_tzs") }),
          { name: "included_km", label: "rentals.included_km", control: "number", min: 0, unit: "km", showWhen: { field: "method", equals: "fixed_excess" }, prefill: fromCard("included_km") },
          tzs("excess_rate_tzs", "rentals.excess_rate", { showWhen: { field: "method", equals: "fixed_excess" }, prefill: fromCard("excess_rate_tzs") }),
          { name: "billable_km", label: "rentals.billable_km", control: "auto", format: "km", compute: (v) => rentalCharges(v).billableKm },
        ],
      },
      {
        title: "rentals.section.charges",
        fields: [
          tzs("other_charges_tzs", "rentals.other_charges"),
          { name: "vat_pct", label: "rentals.vat_pct", control: "number", min: 0, max: 100, step: 0.1, unit: "%", prefill: fromCard("km_vat_pct") },
          charge("rental_charge", "rentals.rental_charge", (c) => c.rental),
          charge("subtotal", "rentals.subtotal", (c) => c.subtotal),
          charge("vat", "rentals.vat", (c) => c.vat),
          charge("total", "rentals.total", (c) => c.total),
          ...closingFields,
        ],
      },
    ],
  },
  // The Rental Calculator sheet of the KM calculator.
  list: {
    select,
    orderBy: { column: "date_from", ascending: false },
    in: { method: ["km_only", "fixed_excess", "cost_based"] },
    searchKeys: ["registration", "customer", "vehicle_type", "booking_ref"],
    derive: (r) => ({ period: period(r.date_from, r.date_to), km_status: kmStatus(r) }),
    totals: ["rental_charge_tzs", "vat_tzs", "total_tzs"],
    columns: [
      { key: "registration", header: "rentals.registration" },
      { key: "vehicle_type", header: "rentals.vehicle_type" },
      COMPANY_COL,
      { key: "period", header: "rentals.period" },
      { key: "method", header: "rentals.method", type: "label", options: ALL_METHODS },
      { key: "opening_km", header: "rentals.opening_km", type: "km" },
      { key: "closing_km", header: "rentals.closing_km", type: "km" },
      { key: "km_run", header: "rentals.km_run", type: "km" },
      { key: "rate_per_km_tzs", header: "rentals.rate_per_km", type: "tzs" },
      { key: "fixed_fee_tzs", header: "rentals.fixed_fee", type: "tzs" },
      { key: "included_km", header: "rentals.included_km", type: "km" },
      { key: "excess_rate_tzs", header: "rentals.excess_rate", type: "tzs" },
      { key: "billable_km", header: "rentals.billable_km", type: "km" },
      { key: "rental_charge_tzs", header: "rentals.rental_charge", type: "tzs" },
      { key: "vat_tzs", header: "rentals.vat", type: "tzs" },
      { key: "total_tzs", header: "rentals.total", type: "tzs" },
      { key: "km_status", header: "rentals.status" },
    ],
  },
};
