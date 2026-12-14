import type { Field, Option } from "@/lib/forms/schema";
import type { ModuleDef } from "./types";
import { daysBetween, rentalCharges } from "@/lib/rentals";

/** Vehicle rentals (Fleet database): the rental calculators (daily, with or without fuel, and by km) as records. */

const METHODS: Option[] = [
  { value: "daily", label: "rentals.method.daily", hint: "rentals.method.daily_hint" },
  { value: "km_only", label: "rentals.method.km_only", hint: "rentals.method.km_only_hint" },
  { value: "fixed_excess", label: "rentals.method.fixed_excess", hint: "rentals.method.fixed_excess_hint" },
  { value: "cost_based", label: "rentals.method.cost_based", hint: "rentals.method.cost_based_hint" },
];
const RATE_FROM: Option[] = [
  { value: "costs", label: "rentals.rate_from.costs" },
  { value: "typed", label: "rentals.rate_from.typed" },
];

const DAILY = { field: "method", equals: "daily" };
const KM = { field: "method", in: ["km_only", "fixed_excess", "cost_based"] };
const tzs = (name: string, label: string, extra: Partial<Field> = {}): Field => ({ name, label, control: "number", min: 0, unit: "TZS", ...extra }) as Field;
const charge = (name: string, label: string, pick: (c: ReturnType<typeof rentalCharges>) => number | null): Field => ({ name, label, control: "auto", format: "tzs", compute: (v) => pick(rentalCharges(v)) });

export const vehicleRentals: ModuleDef = {
  key: "fleet.rentals",
  path: "/fleet/rentals",
  resource: "fleet.rentals",
  table: "vehicle_rentals",
  title: "rentals.title",
  description: "rentals.description",
  newLabel: "rentals.new",
  exportName: "vehicle-rentals",
  optionSources: ["vehicles"],
  defaults: { method: "daily", rate_from: "costs", fuel_included: true, billable_days: 22, expected_km: 3000, markup_pct: 20, standby_days: 0, standby_factor: 0.5, fuel_per_day_tzs: 0, other_charges_tzs: 0, vat_pct: 0 },
  titleOf: (r) => `${(r.vehicle as { registration?: string } | undefined)?.registration ?? ""} ${r.customer ?? ""}`.trim(),
  schema: {
    table: "vehicle_rentals",
    resource: "fleet.rentals",
    sections: [
      {
        title: "rentals.section.booking",
        fields: [
          { name: "booking_ref", label: "rentals.booking_ref", control: "text" },
          { name: "vehicle_id", label: "inspections.vehicle", control: "select", source: "vehicles", required: true },
          { name: "customer", label: "rentals.customer", control: "text", required: true },
          { name: "date_from", label: "rentals.date_from", control: "date", required: true },
          { name: "date_to", label: "rentals.date_to", control: "date" },
          { name: "method", label: "rentals.method", control: "radio", options: METHODS, required: true },
        ],
      },
      {
        title: "rentals.section.costs",
        description: "rentals.section.costs_hint",
        fields: [
          { name: "rate_from", label: "rentals.rate_from", control: "radio", inline: true, options: RATE_FROM, required: true, showWhen: DAILY },
          tzs("cost_depreciation_tzs", "rentals.cost.depreciation"),
          tzs("cost_insurance_tzs", "rentals.cost.insurance"),
          tzs("cost_licence_tzs", "rentals.cost.licence"),
          tzs("cost_maintenance_tzs", "rentals.cost.maintenance"),
          tzs("cost_tyres_tzs", "rentals.cost.tyres"),
          tzs("cost_driver_tzs", "rentals.cost.driver"),
          tzs("cost_admin_tzs", "rentals.cost.admin"),
          tzs("cost_fuel_tzs", "rentals.cost.fuel", { description: "rentals.cost.fuel_hint", showWhen: KM }),
          tzs("cost_other_tzs", "rentals.cost.other"),
          { name: "monthly_cost", label: "rentals.monthly_cost", control: "auto", format: "tzs", compute: (v) => rentalCharges(v).monthlyCost },
          { name: "billable_days", label: "rentals.billable_days", control: "number", min: 0, step: 0.5, description: "rentals.billable_days_hint", showWhen: DAILY },
          { name: "expected_km", label: "rentals.expected_km", control: "number", min: 0, unit: "km", showWhen: KM },
          { name: "markup_pct", label: "rentals.markup_pct", control: "number", min: 0, step: 0.1, unit: "%", description: "rentals.markup_hint" },
        ],
      },
      {
        title: "rentals.section.daily",
        fields: [
          { name: "daily_cost", label: "rentals.daily_cost", control: "auto", format: "tzs", showWhen: DAILY, compute: (v) => rentalCharges(v).dailyCost },
          tzs("daily_rate_tzs", "rentals.daily_rate", { showWhen: { field: "rate_from", equals: "typed" } }),
          { ...charge("daily_rate_calc", "rentals.daily_rate_used", (c) => c.dailyRate), showWhen: DAILY },
          { name: "rental_days", label: "rentals.rental_days", control: "number", min: 0, step: 0.5, showWhen: DAILY, prefill: { deps: ["date_from", "date_to"], compute: (v) => daysBetween(v.date_from, v.date_to) } },
          { name: "standby_days", label: "rentals.standby_days", control: "number", min: 0, step: 0.5, showWhen: DAILY },
          { name: "standby_factor", label: "rentals.standby_factor", control: "number", min: 0, max: 1, step: 0.05, description: "rentals.standby_factor_hint", showWhen: DAILY },
          { ...charge("standby_rate", "rentals.standby_rate", (c) => c.standbyRate), showWhen: DAILY },
          { name: "fuel_included", label: "rentals.fuel_included", control: "switch", description: "rentals.fuel_included_hint", showWhen: DAILY },
          tzs("fuel_per_day_tzs", "rentals.fuel_per_day", { showWhen: { field: "fuel_included", equals: true } }),
        ],
      },
      {
        title: "rentals.section.km",
        fields: [
          { name: "opening_km", label: "rentals.opening_km", control: "number", min: 0, unit: "km", showWhen: KM },
          { name: "closing_km", label: "rentals.closing_km", control: "number", min: 0, unit: "km", showWhen: KM },
          { name: "km_run", label: "rentals.km_run", control: "auto", format: "km", showWhen: KM, compute: (v) => rentalCharges(v).kmRun },
          tzs("rate_per_km_tzs", "rentals.rate_per_km", { showWhen: { field: "method", equals: "km_only" } }),
          tzs("fixed_fee_tzs", "rentals.fixed_fee", { showWhen: { field: "method", equals: "fixed_excess" } }),
          { name: "included_km", label: "rentals.included_km", control: "number", min: 0, unit: "km", showWhen: { field: "method", equals: "fixed_excess" } },
          tzs("excess_rate_tzs", "rentals.excess_rate", { showWhen: { field: "method", equals: "fixed_excess" } }),
          { name: "billable_km", label: "rentals.billable_km", control: "auto", format: "km", showWhen: { field: "method", equals: "fixed_excess" }, compute: (v) => rentalCharges(v).billableKm },
          { name: "cost_per_km", label: "rentals.cost_per_km", control: "auto", format: "tzs", digits: 2, showWhen: { field: "method", equals: "cost_based" }, compute: (v) => rentalCharges(v).costPerKm },
          { name: "rate_per_km_calc", label: "rentals.rate_per_km", control: "auto", format: "tzs", digits: 2, showWhen: { field: "method", equals: "cost_based" }, compute: (v) => rentalCharges(v).ratePerKm },
        ],
      },
      {
        title: "rentals.section.charges",
        fields: [
          tzs("other_charges_tzs", "rentals.other_charges"),
          { name: "vat_pct", label: "rentals.vat_pct", control: "number", min: 0, max: 100, step: 0.1, unit: "%" },
          charge("rental_charge", "rentals.rental_charge", (c) => c.rental),
          { ...charge("standby_charge", "rentals.standby_charge", (c) => c.standby), showWhen: DAILY },
          { ...charge("fuel_charge", "rentals.fuel_charge", (c) => c.fuel), showWhen: { field: "fuel_included", equals: true } },
          charge("subtotal", "rentals.subtotal", (c) => c.subtotal),
          charge("vat", "rentals.vat", (c) => c.vat),
          charge("total", "rentals.total", (c) => c.total),
          { ...charge("profit", "rentals.profit", (c) => c.profit), description: "rentals.profit_hint" },
          { name: "notes", label: "common.notes", control: "textarea" },
          { name: "documents", label: "common.documents", control: "file", bucket: "forms", multiple: true, labels: ["rentals.doc.contract", "rentals.doc.invoice"] },
        ],
      },
    ],
  },
  list: {
    select: "*, vehicle:vehicles(registration, make, model)",
    orderBy: { column: "date_from", ascending: false },
    searchKeys: ["vehicle.registration", "customer", "booking_ref"],
    totals: ["rental_charge_tzs", "standby_charge_tzs", "fuel_charge_tzs", "other_charges_tzs", "vat_tzs", "total_tzs", "profit_tzs"],
    columns: [
      { key: "date_from", header: "rentals.date_from", type: "date" },
      { key: "date_to", header: "rentals.date_to", type: "date" },
      { key: "booking_ref", header: "rentals.booking_ref" },
      { key: "vehicle.registration", header: "fleet.reg" },
      { key: "customer", header: "rentals.customer" },
      { key: "method", header: "rentals.method", type: "label", options: METHODS },
      { key: "rental_days", header: "rentals.rental_days", type: "number", digits: 1 },
      { key: "standby_days", header: "rentals.standby_days", type: "number", digits: 1 },
      { key: "km_run", header: "rentals.km_run", type: "km" },
      { key: "daily_rate_tzs", header: "rentals.daily_rate", type: "tzs" },
      { key: "rate_per_km_tzs", header: "rentals.rate_per_km", type: "tzs" },
      { key: "rental_charge_tzs", header: "rentals.rental_charge", type: "tzs" },
      { key: "standby_charge_tzs", header: "rentals.standby_charge", type: "tzs" },
      { key: "fuel_charge_tzs", header: "rentals.fuel_charge", type: "tzs" },
      { key: "other_charges_tzs", header: "rentals.other_charges", type: "tzs" },
      { key: "vat_tzs", header: "rentals.vat", type: "tzs" },
      { key: "total_tzs", header: "rentals.total", type: "tzs" },
      { key: "profit_tzs", header: "rentals.profit", type: "tzs" },
    ],
  },
};
