import type { MonthSheet, SheetLine } from "@/lib/fleet-cost-sheet";
import { CHART_COLORS, type ChartSpec } from "@/lib/xlsx-charts";

/**
 * What the fleet cost Excel and PDF share beyond the monthly sheets: the mid year halves (Jan-Jun,
 * Jul-Dec), the annual overview and the graphs, all worked out from the same monthly sheets.
 */

export const num = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));
export const div = (a: number, b: number, times = 1): number | null => (b > 0 ? (a / b) * times : null);
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One vehicle over several months. */
export type VehicleSum = { makeModel: string; plate: string; workDays: number; daysUsed: number; daysWorkshop: number; km: number; odo: number | null; fuelL: number; fuel: number; maint: number; repair: number; misc: number; tyre: number; carWash: number; total: number };

/** Availability (1 - workshop / work days) and utilization (used / work days), as fractions. */
export const availability = (a: { workDays: number; daysWorkshop: number }) => (a.workDays > 0 ? 1 - a.daysWorkshop / a.workDays : null);
export const utilization = (a: { workDays: number; daysUsed: number }) => (a.workDays > 0 ? a.daysUsed / a.workDays : null);

export function sumByVehicle(sheets: MonthSheet[]): VehicleSum[] {
  const by = new Map<string, VehicleSum>();
  for (const s of sheets) {
    for (const l of s.lines) {
      const k = String(l.plate);
      const a = by.get(k) ?? { makeModel: String(l.makeModel), plate: k, workDays: 0, daysUsed: 0, daysWorkshop: 0, km: 0, odo: null, fuelL: 0, fuel: 0, maint: 0, repair: 0, misc: 0, tyre: 0, carWash: 0, total: 0 };
      a.workDays += num(l.workDays);
      a.daysUsed += num(l.daysUsed);
      a.daysWorkshop += num(l.daysWorkshop);
      a.km += num(l.kmRun);
      if (l.odometer !== null && l.odometer !== "") a.odo = Math.max(a.odo ?? 0, num(l.odometer));
      a.fuelL += num(l.fuelL);
      a.fuel += num(l.fuel);
      a.maint += num(l.maint);
      a.repair += num(l.repair);
      a.misc += num(l.misc);
      a.tyre += num(l.tyre);
      a.carWash += num(l.carWash);
      a.total = a.fuel + a.maint + a.repair + a.misc + a.tyre + a.carWash;
      by.set(k, a);
    }
  }
  return [...by.values()];
}

export function sumAll(rows: VehicleSum[]): VehicleSum {
  const S = (k: keyof VehicleSum) => rows.reduce((s, a) => s + num(a[k]), 0);
  return { makeModel: "", plate: "Total", workDays: S("workDays"), daysUsed: S("daysUsed"), daysWorkshop: S("daysWorkshop"), km: S("km"), odo: null, fuelL: S("fuelL"), fuel: S("fuel"), maint: S("maint"), repair: S("repair"), misc: S("misc"), tyre: S("tyre"), carWash: S("carWash"), total: S("total") };
}

/** A mid year half that has months in the dates chosen. */
export type MidYear = { year: number; half: 1 | 2; label: string; long: string; endMonth: string; sheets: MonthSheet[]; rows: VehicleSum[]; total: VehicleSum };

export function midYears(sheets: MonthSheet[]): MidYear[] {
  const years = [...new Set(sheets.map((s) => Number(s.month.slice(0, 4))))];
  const out: MidYear[] = [];
  for (const year of years) {
    for (const half of [1, 2] as const) {
      const part = sheets.filter((s) => Number(s.month.slice(0, 4)) === year && (half === 1 ? Number(s.month.slice(5)) <= 6 : Number(s.month.slice(5)) >= 7));
      if (!part.length) continue;
      const rows = sumByVehicle(part);
      out.push({ year, half, label: half === 1 ? "Jan-Jun" : "Jul-Dec", long: half === 1 ? "January to June" : "July to December", endMonth: half === 1 ? "June" : "December", sheets: part, rows, total: sumAll(rows) });
    }
  }
  return out;
}

/** The fleet's figures for one month. */
export type MonthTotals = { month: string; km: number; fuel: number; fuelL: number; cost: number; incidents: number | null; injuries: number | null; fatalities: number | null };

export const totalsOf = (s: MonthSheet): MonthTotals => ({
  month: s.month,
  km: num(s.total.kmRun),
  fuel: num(s.total.fuel),
  fuelL: num(s.total.fuelL),
  cost: num(s.total.total),
  incidents: s.crashes ? s.crashes[0]!.actual : null,
  injuries: s.crashes ? s.crashes[1]!.actual : null,
  fatalities: s.crashes ? s.crashes[2]!.actual : null,
});

/** Annual overview row: month name, km, fuel cost/km, L/100 km, running cost/km, incidents, injuries, fatalities per 100,000 km. */
export type AnnualRow = { label: string; has: boolean; km: number | null; fuelPerKm: number | null; lPer100: number | null; costPerKm: number | null; incidents: number | null; injuries: number | null; fatalities: number | null };
export type Annual = { year: number; months: AnnualRow[]; total: AnnualRow };

export function annuals(sheets: MonthSheet[], withCrashes: boolean): Annual[] {
  const byMonth = new Map(sheets.map((s) => [s.month, totalsOf(s)]));
  const years = [...new Set(sheets.map((s) => Number(s.month.slice(0, 4))))];
  const per = (n: number | null, km: number) => (n === null || !withCrashes ? null : div(n * 100000, km));
  const row = (label: string, t: Omit<MonthTotals, "month"> | undefined): AnnualRow =>
    t
      ? { label, has: true, km: t.km, fuelPerKm: div(t.fuel, t.km), lPer100: div(t.fuelL, t.km, 100), costPerKm: div(t.cost, t.km), incidents: per(t.incidents, t.km), injuries: per(t.injuries, t.km), fatalities: per(t.fatalities, t.km) }
      : { label, has: false, km: null, fuelPerKm: null, lPer100: null, costPerKm: null, incidents: null, injuries: null, fatalities: null };
  return years.map((year) => {
    const all: MonthTotals[] = [];
    const months = MONTHS_LONG.map((m, i) => {
      const t = byMonth.get(`${year}-${String(i + 1).padStart(2, "0")}`);
      if (t) all.push(t);
      return row(m, t);
    });
    const S = (k: "km" | "fuel" | "fuelL" | "cost") => all.reduce((s, t) => s + t[k], 0);
    const C = (k: "incidents" | "injuries" | "fatalities") => (withCrashes ? all.reduce((s, t) => s + (t[k] ?? 0), 0) : null);
    const total = row(`Year ${year}`, { km: S("km"), fuel: S("fuel"), fuelL: S("fuelL"), cost: S("cost"), incidents: C("incidents"), injuries: C("injuries"), fatalities: C("fatalities") });
    return { year, months, total };
  });
}

/** The graphs of the report. */
export function fleetCostCharts(sheets: MonthSheet[], withCrashes: boolean): ChartSpec[] {
  const labels = sheets.map((s) => `${MONTHS_SHORT[Number(s.month.slice(5)) - 1]} ${s.month.slice(2, 4)}`);
  const T = sheets.map(totalsOf);
  const pick = (k: keyof SheetLine) => sheets.map((s) => num(s.total[k]));
  const rate = (a: number[], b: number[], times = 1) => a.map((v, i) => div(v, b[i]!, times));
  const km = T.map((t) => t.km);
  const costSeries = (get: (k: "fuel" | "maint" | "repair" | "misc" | "tyre" | "carWash") => number[]) => [
    { name: "Fuel", values: get("fuel") },
    { name: "Maint.", values: get("maint") },
    { name: "Repair", values: get("repair") },
    { name: "Miscel.", values: get("misc") },
    { name: "Tyre", values: get("tyre") },
    { name: "Car wash", values: get("carWash") },
  ];

  const charts: ChartSpec[] = [
    { title: "Running costs per month", subtitle: "TZS, by kind of cost", kind: "stacked", unit: "TZS", labels, series: costSeries((k) => pick(k)) },
    { title: "Km covered per month", subtitle: "All vehicles in the report", kind: "bar", unit: "km", labels, series: [{ name: "Km covered", values: km }] },
    {
      title: "Cost per km",
      subtitle: "TZS per km driven",
      kind: "line",
      unit: "TZS / km",
      labels,
      series: [
        { name: "Running cost per km", values: rate(T.map((t) => t.cost), km) },
        { name: "Fuel cost per km", values: rate(T.map((t) => t.fuel), km), color: CHART_COLORS[2] },
      ],
    },
    { title: "Fuel consumption", subtitle: "Litres per 100 km", kind: "line", unit: "L / 100 km", labels, series: [{ name: "L / 100 km", values: rate(T.map((t) => t.fuelL), km, 100), color: CHART_COLORS[1] }] },
  ];
  if (withCrashes) {
    charts.push({
      title: "Crashes per 100,000 km",
      subtitle: "Vehicle incidents, injuries and fatalities",
      kind: "bar",
      labels,
      series: [
        { name: "Incidents", values: rate(T.map((t) => num(t.incidents)), km, 100000), color: CHART_COLORS[2] },
        { name: "Injuries", values: rate(T.map((t) => num(t.injuries)), km, 100000), color: CHART_COLORS[3] },
        { name: "Fatalities", values: rate(T.map((t) => num(t.fatalities)), km, 100000), color: CHART_COLORS[5] },
      ],
    });
  }
  const top = sumByVehicle(sheets)
    .filter((a) => a.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12);
  if (top.length) {
    charts.push({
      title: "Running costs by vehicle",
      subtitle: top.length === 12 ? "TZS, the 12 costliest vehicles" : "TZS, by vehicle",
      kind: "stacked",
      unit: "TZS",
      labels: top.map((a) => a.plate),
      series: costSeries((k) => top.map((a) => a[k])),
    });
  }
  return charts;
}

export const periodOf = (sheets: MonthSheet[]) => (sheets.length ? `${sheets[0]!.label} to ${sheets[sheets.length - 1]!.label}` : "");
