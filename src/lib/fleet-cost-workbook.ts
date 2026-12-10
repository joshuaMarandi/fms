"use client";

import type { Worksheet } from "exceljs";
import type { DocContext } from "@/lib/export";
import { buildFleetCostSheets, monthsBetween, type FleetCostRow, type MonthSheet, type SheetIncident, type SheetLine, type SheetVehicle } from "@/lib/fleet-cost-sheet";
import { annuals, div, fleetCostCharts, midYears, num, periodOf, type Annual, type MidYear, type VehicleSum } from "@/lib/fleet-cost-summary";
import { renderChart, CHART_COLORS } from "@/lib/xlsx-charts";
import { argb, box, fill, font, fx, NF, note, put, XBook, XC, type XCol, type XGroup, type XValue } from "@/lib/xlsx-design";

/**
 * The fleet cost report as a decorated Excel workbook, laid out like the fleet management data
 * workbook: one sheet per month, Mid year Jan-Jun and Jul-Dec, Annual overview and Graphs. Figures
 * worked out in the sheet are live formulas. Work days, days used, days in workshop, availability
 * and use rate are left out. Costs in TZS.
 */

export type FleetCostInput = {
  rows: FleetCostRow[];
  vehicles: SheetVehicle[];
  from: string;
  to: string;
  incidents: SheetIncident[] | null;
  vehiclesLabel: string;
  filename: string;
  ctx?: DocContext;
};

// ---- Monthly sheet -------------------------------------------------------------------------
export const MONTH_COLS: XCol[] = [
  { header: "No", width: 5, align: "center" },
  { header: "Make / Model", width: 24 },
  { header: "Plate #", width: 12 },
  { header: "Km\nbegin", code: "E1", width: 11, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km\nend", code: "E2", width: 11, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km done\nthis month", code: "E", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km reading\nodometer", code: "F", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Qty fuel\nused (L)", code: "G", width: 11, fmt: NF.one, totalFmt: NF.oneTotal },
  { header: "Fuel", code: "H", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Maint.", code: "I", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Repair", code: "J", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Miscel.", code: "K", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Tyre", code: "U", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Car wash", code: "L", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Total", code: "H+I+J+K+U+L", width: 14, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Fuel cost\nper km", code: "H/E", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Fuel cons.\nL / 100 km", code: "G/E*100", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Cost per km\n(all costs)", code: "Total/E", width: 12, fmt: NF.rate, totalFmt: NF.rate },
];
export const MONTH_GROUPS: XGroup[] = [
  { label: "Vehicle", from: 1, to: 3 },
  { label: "Kilometres", from: 4, to: 7 },
  { label: "Fuel", from: 8, to: 8 },
  { label: "Running costs (TZS)", from: 9, to: 15 },
  { label: "Per km", from: 16, to: 18 },
];

function monthSheet(x: XBook, s: MonthSheet, vehiclesLabel: string) {
  const ws = x.sheet(s.label);
  const top = x.letterhead(ws, MONTH_COLS.length, "Fleet cost · Monthly report", `Month: ${s.label}   ·   Vehicles: ${vehiclesLabel}   ·   Costs in TZS`);
  const first = x.tableHead(ws, top, MONTH_COLS, MONTH_GROUPS, true);
  s.lines.forEach((l, i) => x.bodyRow(ws, first + i, MONTH_COLS, monthValues(l, first + i), i % 2 === 1));
  const lastData = first + s.lines.length - 1;
  const rt = lastData + 1;
  const sum = (col: string, result: number) => fx(`SUM(${col}${first}:${col}${lastData})`, result);
  const t = s.total;
  x.totalRow(ws, rt, MONTH_COLS, [
    "",
    "",
    "Total",
    null,
    null,
    sum("F", num(t.kmRun)),
    null,
    sum("H", num(t.fuelL)),
    sum("I", num(t.fuel)),
    sum("J", num(t.maint)),
    sum("K", num(t.repair)),
    sum("L", num(t.misc)),
    sum("M", num(t.tyre)),
    sum("N", num(t.carWash)),
    sum("O", num(t.total)),
    fx(`IFERROR(I${rt}/F${rt},"")`, t.fuelPerKm ?? ""),
    fx(`IFERROR(H${rt}/F${rt}*100,"")`, t.lPer100 ?? ""),
    fx(`IFERROR(O${rt}/F${rt},"")`, t.costPerKm ?? ""),
  ]);
  if (s.crashes) crashBlock(ws, rt + 2, `F${rt}`, s.crashes);
  x.finish(ws, top, first, 3);
}

function monthValues(l: SheetLine, r: number): XValue[] {
  return [
    l.no,
    l.makeModel,
    l.plate,
    l.kmStart,
    l.kmEnd,
    fx(`IF(AND(ISNUMBER(D${r}),ISNUMBER(E${r})),E${r}-D${r},0)`, num(l.kmRun)),
    fx(`IF(ISNUMBER(E${r}),E${r},"")`, l.kmEnd ?? ""),
    num(l.fuelL),
    num(l.fuel),
    num(l.maint),
    num(l.repair),
    num(l.misc),
    num(l.tyre),
    num(l.carWash),
    fx(`SUM(I${r}:N${r})`, num(l.total)),
    fx(`IFERROR(I${r}/F${r},"")`, l.fuelPerKm ?? ""),
    fx(`IFERROR(H${r}/F${r}*100,"")`, l.lPer100 ?? ""),
    fx(`IFERROR(O${r}/F${r},"")`, l.costPerKm ?? ""),
  ];
}

/** Crashes and vehicle incidents: actual numbers, km driven, per 100,000 km (live formulas). */
function crashBlock(ws: Worksheet, row: number, kmRef: string, crashes: { label: string; actual: number; km: number; per100k: number | null }[]) {
  const heads = ["Crashes and vehicle incidents", "Actual numbers", "Total km driven", "Per 100,000 km driven"];
  const fmts = [NF.intTotal, NF.intTotal, "#,##0.00"];
  heads.forEach((h, j) => {
    const c = ws.getCell(row, j + 2);
    c.value = h;
    c.font = font({ size: 9, bold: true, color: { argb: XC.white } });
    c.fill = fill(XC.dark);
    c.alignment = { horizontal: j === 0 ? "left" : "center", vertical: "middle", wrapText: true, indent: j === 0 ? 1 : 0 };
    c.border = box(XC.white);
  });
  ws.getRow(row).height = 28;
  crashes.forEach((k, i) => {
    const r = row + 1 + i;
    const vals: XValue[] = [k.label, k.actual, fx(kmRef, k.km), fx(`IFERROR(C${r}*100000/D${r},"")`, k.per100k ?? "")];
    vals.forEach((v, j) => {
      const c = ws.getCell(r, j + 2);
      put(c, v);
      c.font = font();
      c.border = box();
      if (i % 2 === 1) c.fill = fill(XC.soft);
      if (j > 0) {
        c.numFmt = fmts[j - 1]!;
        c.alignment = { horizontal: "right" };
      } else c.alignment = { indent: 1 };
    });
    ws.getRow(r).height = 16;
  });
}

// ---- Mid year ------------------------------------------------------------------------------
export const midCols = (endMonth: string): XCol[] => [
  { header: "No", width: 5, align: "center" },
  { header: "Make / Model", width: 24 },
  { header: "Plate No", width: 12 },
  { header: "Km\ncovered", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Average\nkm / month", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
  { header: `Km reading\n(end of ${endMonth})`, width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Qty fuel\nused (L)", width: 11, fmt: NF.one, totalFmt: NF.oneTotal },
  { header: "Fuel", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Maint.", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Repair", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Miscel.", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Tyre", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Car wash", width: 13, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Total", width: 14, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Fuel cost\nper km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Fuel cons.\nL / 100 km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Maint.\ncost / km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Repair\ncost / km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "CpK (all\nrunning costs)", width: 13, fmt: NF.rate, totalFmt: NF.rate },
];
export const MID_GROUPS: XGroup[] = [
  { label: "Vehicle", from: 1, to: 3 },
  { label: "Kilometres", from: 4, to: 6 },
  { label: "Fuel", from: 7, to: 7 },
  { label: "Running costs (TZS)", from: 8, to: 14 },
  { label: "Cost per km (TZS)", from: 15, to: 19 },
];

function midYearSheet(x: XBook, m: MidYear, vehiclesLabel: string) {
  const ws = x.sheet(`Mid Year ${m.label} ${m.year}`, argb(CHART_COLORS[1]!));
  const cols = midCols(m.endMonth);
  const months = m.sheets.length;
  const top = x.letterhead(ws, cols.length, `Fleet cost · Mid year report ${m.label} ${m.year}`, `${m.long} ${m.year} (${months} month${months === 1 ? "" : "s"} in the dates chosen)   ·   Vehicles: ${vehiclesLabel}   ·   Costs in TZS`);
  const first = x.tableHead(ws, top, cols, MID_GROUPS);
  const q = (a: number, b: number, times = 1) => div(a, b, times) ?? "";
  const ratios = (r: number, a: VehicleSum): XValue[] => [
    fx(`IFERROR(H${r}/D${r},"")`, q(a.fuel, a.km)),
    fx(`IFERROR(G${r}/D${r}*100,"")`, q(a.fuelL, a.km, 100)),
    fx(`IFERROR(I${r}/D${r},"")`, q(a.maint, a.km)),
    fx(`IFERROR(J${r}/D${r},"")`, q(a.repair, a.km)),
    fx(`IFERROR(N${r}/D${r},"")`, q(a.total, a.km)),
  ];
  m.rows.forEach((a, i) => {
    const r = first + i;
    x.bodyRow(ws, r, cols, [i + 1, a.makeModel, a.plate, a.km, fx(`IFERROR(D${r}/${months},"")`, a.km / months), a.odo, a.fuelL, a.fuel, a.maint, a.repair, a.misc, a.tyre, a.carWash, fx(`SUM(H${r}:M${r})`, a.total), ...ratios(r, a)], i % 2 === 1);
  });
  const lastData = first + m.rows.length - 1;
  const rt = lastData + 1;
  const sum = (col: string, result: number) => fx(`SUM(${col}${first}:${col}${lastData})`, result);
  const t = m.total;
  x.totalRow(ws, rt, cols, ["", "", "Total", sum("D", t.km), fx(`IFERROR(D${rt}/${months},"")`, t.km / months), null, sum("G", t.fuelL), sum("H", t.fuel), sum("I", t.maint), sum("J", t.repair), sum("K", t.misc), sum("L", t.tyre), sum("M", t.carWash), sum("N", t.total), ...ratios(rt, t)]);
  x.finish(ws, top, first, 3);
}

// ---- Annual overview -----------------------------------------------------------------------
export const ANNUAL_COLS: XCol[] = [
  { header: "Months", width: 14 },
  { header: "KM covered", width: 14, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Fuel cost per km\n(TZS)", width: 15, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Fuel consumption\n/ 100 km (L)", width: 15, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Running cost per km\n(TZS)", width: 16, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Vehicle incidents\nper 100,000 km", width: 16, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Injuries\nper 100,000 km", width: 15, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Fatalities\nper 100,000 km", width: 15, fmt: NF.rate, totalFmt: NF.rate },
];
export const ANNUAL_GROUPS: XGroup[] = [
  { label: "Period", from: 1, to: 1 },
  { label: "Use and running costs", from: 2, to: 5 },
  { label: "Safety", from: 6, to: 8 },
];
export const annualNote = (withCrashes: boolean) =>
  withCrashes
    ? "Per-km figures of the year are the year's totals divided by the km covered. Safety: incidents recorded in Safety, per 100,000 km."
    : "Per-km figures of the year are the year's totals divided by the km covered. Safety figures are shown for all vehicles only.";

function annualSheet(x: XBook, a: Annual, withCrashes: boolean, vehiclesLabel: string) {
  const ws = x.sheet(`Annual Overview ${a.year}`, argb(CHART_COLORS[2]!));
  const top = x.letterhead(ws, ANNUAL_COLS.length, `Fleet cost · Annual overview ${a.year}`, `Year: ${a.year}   ·   Vehicles: ${vehiclesLabel}`);
  const first = x.tableHead(ws, top, ANNUAL_COLS, ANNUAL_GROUPS);
  const vals = (r: (typeof a.months)[number]): XValue[] => [r.label, r.km, r.fuelPerKm, r.lPer100, r.costPerKm, r.incidents, r.injuries, r.fatalities];
  a.months.forEach((r, i) => x.bodyRow(ws, first + i, ANNUAL_COLS, vals(r), i % 2 === 1));
  const tv = vals(a.total);
  tv[1] = fx(`SUM(B${first}:B${first + 11})`, a.total.km ?? 0);
  x.totalRow(ws, first + 12, ANNUAL_COLS, tv);
  note(ws, first + 14, annualNote(withCrashes));
  x.finish(ws, top, first, 1);
}

// ---- Graphs --------------------------------------------------------------------------------
function graphsSheet(x: XBook, sheets: MonthSheet[], withCrashes: boolean, vehiclesLabel: string) {
  const ws = x.sheet("Graphs", argb(CHART_COLORS[4]!));
  for (let i = 1; i <= 20; i++) ws.getColumn(i).width = 11.5;
  const top = x.letterhead(ws, 18, "Fleet cost · Graphs", `Period: ${periodOf(sheets)}   ·   Vehicles: ${vehiclesLabel}`);
  const w = 640;
  const h = Math.round((w * 420) / 900);
  fleetCostCharts(sheets, withCrashes).forEach((spec, i) => {
    const img = renderChart(spec);
    const id = x.wb.addImage({ base64: img.base64, extension: "png" });
    ws.addImage(id, { tl: { col: i % 2 === 0 ? 0.3 : 9.3, row: top - 1 + Math.floor(i / 2) * 17 + 0.3 }, ext: { width: w, height: h } });
  });
  ws.views = [{ showGridLines: false }];
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
}

// ---- The workbook --------------------------------------------------------------------------
export async function exportFleetCostWorkbook(o: FleetCostInput) {
  const x = await XBook.open("Fleet cost", o.ctx);
  const sheets = buildFleetCostSheets(o.rows, o.vehicles, monthsBetween(o.from, o.to), o.incidents);
  const withCrashes = !!o.incidents;
  for (const s of sheets) monthSheet(x, s, o.vehiclesLabel);
  for (const m of midYears(sheets)) midYearSheet(x, m, o.vehiclesLabel);
  for (const a of annuals(sheets, withCrashes)) annualSheet(x, a, withCrashes, o.vehiclesLabel);
  if (sheets.length) graphsSheet(x, sheets, withCrashes, o.vehiclesLabel);
  await x.save(o.filename);
}
