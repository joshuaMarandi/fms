/**
 * The rental calculators must give the workbooks' results. tests/fixtures/rental-excel.json holds the
 * three workbooks (Vehicle_Daily_Rental_Calculator, its Excluding_Fuel copy, Vehicle_Rental_KM_Calculator)
 * recalculated with these sample inputs; the app's figures (src/lib/rentals.ts) must equal them to the cent.
 * Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kmCostRate, rentalCharges } from "../src/lib/rentals.ts";

type DailyIn = { costs: number[]; billable: number; markup: number; days: number; standby: number; factor: number; fuel: number; other: number; vat: number };
type KmIn = { method: "KM Only" | "Fixed + Excess"; open: number; close: number; rate: number | null; fixed: number | null; included: number | null; excess: number | null };
type Fix = {
  daily: { input: DailyIn; excel: Record<string, number> }[];
  daily_excl_fuel: { input: DailyIn; excel: Record<string, number> }[];
  km: { input: KmIn; excel: Record<string, number | string> }[];
};
const fix = JSON.parse(readFileSync(new URL("./fixtures/rental-excel.json", import.meta.url), "utf8")) as Fix;

const COSTS = ["cost_depreciation_tzs", "cost_insurance_tzs", "cost_licence_tzs", "cost_maintenance_tzs", "cost_tyres_tzs", "cost_driver_tzs", "cost_admin_tzs", "cost_other_tzs"];
/** The workbook's row order: depreciation, insurance, licence, maintenance, tyres, driver, administration, other. */
const dailyValues = (s: DailyIn, fuelIncluded: boolean) => ({
  method: "daily",
  rate_from: "costs",
  ...Object.fromEntries(COSTS.map((k, i) => [k, s.costs[i]])),
  billable_days: s.billable,
  markup_pct: s.markup * 100,
  rental_days: s.days,
  standby_days: s.standby,
  standby_factor: s.factor,
  fuel_included: fuelIncluded,
  fuel_per_day_tzs: s.fuel,
  other_charges_tzs: s.other,
  vat_pct: s.vat * 100,
});
/** Equal to the cent (the app shows money to two decimals). */
const cents = (app: number | null, excel: number, what: string) => assert.ok(app !== null && Math.abs(app - excel) < 0.006, `${what}: app ${app}, Excel ${excel}`);

for (const [book, rows, fuelIncluded] of [
  ["Daily", fix.daily, true],
  ["Daily excluding fuel", fix.daily_excl_fuel, false],
] as const) {
  rows.forEach(({ input, excel }, i) => {
    test(`${book} calculator, sample ${i + 1}`, () => {
      const c = rentalCharges(dailyValues(input, fuelIncluded));
      cents(c.monthlyCost, excel.monthly, "total monthly costs");
      cents(c.dailyCost, excel.dailyCost, "daily cost");
      cents(c.dailyRate, excel.dailyRate, "daily base rental rate");
      cents(c.standbyRate, excel.standbyRate, "daily standby rate");
      cents(c.rental, excel.rental, "rental day charges");
      cents(c.standby, excel.standby, "standby charges");
      cents(c.fuel, excel.fuel, "fuel charges");
      cents(c.subtotal, excel.subtotal, "subtotal");
      cents(c.vat, excel.vat, "VAT amount");
      cents(c.total, excel.total, "total rental charge");
      cents(c.profit, excel.profit, "estimated profit before tax");
    });
  });
}

fix.km.forEach(({ input, excel }, i) => {
  test(`KM calculator, sample ${i + 1} (${input.method})`, () => {
    const c = rentalCharges({
      method: input.method === "KM Only" ? "km_only" : "fixed_excess",
      opening_km: input.open,
      closing_km: input.close,
      rate_per_km_tzs: input.rate,
      fixed_fee_tzs: input.fixed,
      included_km: input.included,
      excess_rate_tzs: input.excess,
    });
    assert.equal(c.kmRun, excel.kmRun, "km run");
    assert.equal(c.billableKm, excel.billableKm, "billable km");
    cents(c.rental, excel.rental as number, "rental charge");
  });
});

// Cost Rate Builder sheet of Vehicle_Rental_KM_Calculator.xlsx, its sample figures (the workbook's own
// results: B12 2,900,000, B17 966.666..., B19 1,160), plus a case with no expected km (IFERROR gives 0).
test("KM cost rate builder matches the workbook", () => {
  const r = kmCostRate({ km_cost_depreciation_tzs: 1200000, km_cost_insurance_tzs: 200000, km_cost_maintenance_tzs: 350000, km_cost_tyres_tzs: 150000, km_cost_admin_tzs: 100000, km_cost_fuel_tzs: 900000, km_cost_driver_tzs: 0, km_cost_other_tzs: 0, km_expected_km: 3000, km_markup_pct: 20 });
  assert.equal(r.monthlyCost, 2900000);
  assert.equal(r.costPerKm, 966.67);
  assert.equal(r.ratePerKm, 1160);
  const none = kmCostRate({ km_cost_depreciation_tzs: 500000, km_expected_km: 0, km_markup_pct: 20 });
  assert.equal(none.costPerKm, 0);
  assert.equal(none.ratePerKm, 0);
});
