/**
 * Fleet cost report laid out like the fleet management data workbook's monthly sheet: one sheet per
 * month, every vehicle (No, Make / Model, Plate #), its work days, days used and days in the workshop,
 * kilometres, fuel and costs, per-km figures, availability and utilization, a Total row, then crashes
 * and vehicle incidents per 100,000 km. Costs in TZS.
 *
 * Work days: the days of the month in the dates chosen (up to today). Days used: days with a trip log
 * with km. Days in workshop: from date in to date out of the job cards. Availability = 1 - workshop /
 * work days; utilization = days used / work days.
 */

export type FleetCostRow = Record<string, unknown>;
export type SheetVehicle = { id: string; registration: string; make: string | null; model: string | null };
export type SheetIncident = { occurred_at: string; injuries: number | null; fatalities: number | null };

/** The columns of the sheet in order: key, code (as in the workbook), heading (two lines), kind. */
export const SHEET_COLUMNS = [
  { key: "no", code: "", head: ["No", ""], kind: "text" },
  { key: "makeModel", code: "", head: ["Make / Model", ""], kind: "text" },
  { key: "plate", code: "", head: ["Plate #", ""], kind: "text" },
  { key: "workDays", code: "A", head: ["Work", "days"], kind: "days" },
  { key: "daysUsed", code: "B", head: ["Days", "used"], kind: "days" },
  { key: "daysWorkshop", code: "C", head: ["Days in", "workshop"], kind: "days" },
  { key: "kmStart", code: "E1", head: ["Km", "begin"], kind: "km" },
  { key: "kmEnd", code: "E2", head: ["Km", "end"], kind: "km" },
  { key: "kmRun", code: "E", head: ["Km done", "this month"], kind: "km" },
  { key: "odometer", code: "F", head: ["Km reading", "odometer"], kind: "km" },
  { key: "fuelL", code: "G", head: ["Qty fuel", "used (L)"], kind: "litres" },
  { key: "fuel", code: "H", head: ["TZS", "Fuel"], kind: "tzs" },
  { key: "maint", code: "I", head: ["TZS", "Maint."], kind: "tzs" },
  { key: "repair", code: "J", head: ["TZS", "Repair"], kind: "tzs" },
  { key: "misc", code: "K", head: ["TZS", "Miscel."], kind: "tzs" },
  { key: "tyre", code: "U", head: ["TZS", "Tyre"], kind: "tzs" },
  { key: "carWash", code: "L", head: ["TZS", "Car wash"], kind: "tzs" },
  { key: "total", code: "H+I+J+K+U+L", head: ["TZS", "Total"], kind: "tzs" },
  { key: "fuelPerKm", code: "H/E", head: ["Fuel cost", "per km"], kind: "rate" },
  { key: "lPer100", code: "G/E*100", head: ["Fuel cons.", "Liters / 100 Km"], kind: "rate" },
  { key: "costPerKm", code: "Total/E", head: ["Cost per Km", "Fuel/Maint/Miscl./tyre/repair/wash"], kind: "rate" },
  { key: "availability", code: "1-C/A", head: ["Availability", "%"], kind: "pct" },
  { key: "utilization", code: "B/A", head: ["Utilization", "%"], kind: "pct" },
] as const;

export type SheetKey = (typeof SHEET_COLUMNS)[number]["key"];
export type SheetLine = Record<SheetKey, string | number | null>;
export type CrashLine = { label: string; actual: number; km: number; per100k: number | null };
export type MonthSheet = { month: string; label: string; workDays: number; lines: SheetLine[]; total: SheetLine; crashes: CrashLine[] | null };

const n = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));
const ratio = (a: number, b: number, times = 1) => (b > 0 ? Math.round((a / b) * times * 100) / 100 : null);

/** "2026-01" .. for every month from `from` to `to` (inclusive). */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const [ty, tm] = to.slice(0, 7).split("-").map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** Work days of a month: its days in the dates chosen, up to today. */
export function workDaysOf(month: string, from?: string, to?: string, today = new Date().toISOString().slice(0, 10)): number {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let first = `${month}-01`;
  let last = `${month}-${String(days).padStart(2, "0")}`;
  if (from && from > first) first = from;
  if (to && to < last) last = to;
  if (today < last) last = today;
  if (last < first) return 0;
  return Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86400000) + 1;
}
/** Availability and utilization as fractions (shown as %). */
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 10000 : null);

export const monthLabel = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function line(no: number | string, makeModel: string, plate: string, r: FleetCostRow | undefined, workDays: number): SheetLine {
  const kmStart = r?.km_start == null ? null : n(r.km_start);
  const kmEnd = r?.km_end == null ? null : n(r.km_end);
  const kmRun = kmStart !== null && kmEnd !== null ? kmEnd - kmStart : 0;
  const fuel = n(r?.fuel_tzs);
  const total = fuel + n(r?.maintenance_tzs) + n(r?.repair_tzs) + n(r?.misc_tzs) + n(r?.tyres_tzs) + n(r?.car_wash_tzs);
  const daysUsed = Math.min(n(r?.days_used), workDays);
  const daysWorkshop = Math.min(n(r?.days_workshop), workDays);
  return {
    no,
    makeModel,
    plate,
    workDays,
    daysUsed,
    daysWorkshop,
    kmStart,
    kmEnd,
    kmRun,
    odometer: kmEnd,
    fuelL: n(r?.fuel_litres),
    fuel,
    maint: n(r?.maintenance_tzs),
    repair: n(r?.repair_tzs),
    misc: n(r?.misc_tzs),
    tyre: n(r?.tyres_tzs),
    carWash: n(r?.car_wash_tzs),
    total,
    fuelPerKm: ratio(fuel, kmRun),
    lPer100: ratio(n(r?.fuel_litres), kmRun, 100),
    costPerKm: ratio(total, kmRun),
    availability: workDays > 0 ? Math.round((1 - daysWorkshop / workDays) * 10000) / 10000 : null,
    utilization: pct(daysUsed, workDays),
  };
}

/**
 * The month sheets: every vehicle (or the one chosen) in each month, its figures, the Total row (sums;
 * the per-km figures of the whole fleet) and, for the whole fleet, crashes per 100,000 km.
 */
export function buildFleetCostSheets(rows: FleetCostRow[], vehicles: SheetVehicle[], months: string[], incidents: SheetIncident[] | null, range?: { from: string; to: string }): MonthSheet[] {
  const byKey = new Map(rows.map((r) => [`${String(r.month).slice(0, 7)}|${r.vehicle}`, r]));
  const fleet = [...vehicles].sort((a, b) => a.registration.localeCompare(b.registration));
  return months.map((month) => {
    const workDays = workDaysOf(month, range?.from, range?.to);
    const lines = fleet.map((v, i) => line(i + 1, [v.make, v.model].filter(Boolean).join(" "), v.registration, byKey.get(`${month}|${v.registration}`), workDays));
    const sum = (k: SheetKey) => lines.reduce((s, l) => s + n(l[k]), 0);
    const km = sum("kmRun");
    const total: SheetLine = {
      no: "",
      makeModel: "",
      plate: "Total",
      workDays: sum("workDays"),
      daysUsed: sum("daysUsed"),
      daysWorkshop: sum("daysWorkshop"),
      kmStart: null,
      kmEnd: null,
      kmRun: km,
      odometer: null,
      fuelL: sum("fuelL"),
      fuel: sum("fuel"),
      maint: sum("maint"),
      repair: sum("repair"),
      misc: sum("misc"),
      tyre: sum("tyre"),
      carWash: sum("carWash"),
      total: sum("total"),
      fuelPerKm: ratio(sum("fuel"), km),
      lPer100: ratio(sum("fuelL"), km, 100),
      costPerKm: ratio(sum("total"), km),
      availability: sum("workDays") > 0 ? Math.round((1 - sum("daysWorkshop") / sum("workDays")) * 10000) / 10000 : null,
      utilization: pct(sum("daysUsed"), sum("workDays")),
    };
    let crashes: CrashLine[] | null = null;
    if (incidents) {
      const mine = incidents.filter((x) => String(x.occurred_at).slice(0, 7) === month);
      const per = (count: number) => (km > 0 ? Math.round(((count * 100000) / km) * 100) / 100 : null);
      const c = mine.length;
      const inj = mine.reduce((s, x) => s + n(x.injuries), 0);
      const fat = mine.reduce((s, x) => s + n(x.fatalities), 0);
      crashes = [
        { label: "Total number of vehicle incidents", actual: c, km, per100k: per(c) },
        { label: "Total number of injuries", actual: inj, km, per100k: per(inj) },
        { label: "Total number of fatalities", actual: fat, km, per100k: per(fat) },
      ];
    }
    return { month, label: monthLabel(month), workDays, lines, total, crashes };
  });
}

/** A cell as text, the way the sheet shows it. */
export function sheetCell(kind: string, v: string | number | null): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  if (kind === "rate") return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (kind === "pct") return `${(v * 100).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
  if (kind === "litres") return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return Math.round(v).toLocaleString("en-US");
}
