"use client";

import type { Worksheet } from "exceljs";
import type { DocContext } from "@/lib/export";
import { buildFleetCostSheets, monthsBetween, type FleetCostRow, type MonthSheet, type SheetIncident, type SheetLine, type SheetVehicle } from "@/lib/fleet-cost-sheet";
import { annuals, availability, div, fleetCostCharts, midYears, num, periodOf, sumAll, sumByVehicle, utilization, type Annual, type VehicleSum } from "@/lib/fleet-cost-summary";
import { renderChart, CHART_COLORS } from "@/lib/xlsx-charts";
import { argb, box, fill, font, fx, NF, note, put, XBook, XC, type XCol, type XGroup, type XValue } from "@/lib/xlsx-design";

/**
 * The fleet cost report as a decorated Excel workbook, laid out like the fleet management data
 * workbook: Summary (key figures and every vehicle over the dates chosen), one sheet per month,
 * Annual per vehicle (when the dates run over more than one year), Mid year Jan-Jun and Jul-Dec,
 * Annual overview and Graphs. Every figure worked out is a live formula: a summary cell adds up the
 * month sheets (Km covered = January + February + ...), so clicking it shows how it was reached.
 * Costs in TZS.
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

const ref = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;

// ---- Monthly sheet -------------------------------------------------------------------------
// Columns: A No, B Make / Model, C Plate, D Work days, E Days used, F Days in workshop, G Km begin,
// H Km end, I Km done, J Odometer, K Fuel (L), L Fuel, M Maint., N Repair, O Miscel., P Tyre,
// Q Car wash, R Total, S Fuel cost / km, T L / 100 km, U Cost / km, V Availability, W Utilization.
export const MONTH_COLS: XCol[] = [
  { header: "No", width: 5, align: "center" },
  { header: "Make / Model", width: 24 },
  { header: "Plate #", width: 12 },
  { header: "Work\ndays", width: 8, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Days\nused", width: 8, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Days in\nworkshop", width: 9, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km\nbegin", width: 11, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km\nend", width: 11, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km done\nthis month", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Km reading\nodometer", width: 12, fmt: NF.int, totalFmt: NF.intTotal },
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
  { header: "Cost per km\n(all costs)", width: 12, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Availability\n%", width: 11, fmt: NF.pct, totalFmt: NF.pctTotal },
  { header: "Utilization\n%", width: 11, fmt: NF.pct, totalFmt: NF.pctTotal },
];
export const MONTH_GROUPS: XGroup[] = [
  { label: "Vehicle", from: 1, to: 3 },
  { label: "Days", from: 4, to: 6 },
  { label: "Kilometres", from: 7, to: 10 },
  { label: "Fuel", from: 11, to: 11 },
  { label: "Running costs (TZS)", from: 12, to: 18 },
  { label: "Per km", from: 19, to: 21 },
  { label: "Availability and use", from: 22, to: 23 },
];

/** Where a month's figures are in the workbook: its sheet, first vehicle row, Total row and crash rows. */
type MonthRef = { name: string; first: number; total: number; crashes: number | null };

function monthSheet(x: XBook, s: MonthSheet, vehiclesLabel: string): MonthRef {
  const ws = x.sheet(s.label);
  const top = x.letterhead(ws, MONTH_COLS.length, "Fleet cost · Monthly report", `Month: ${s.label}   ·   Vehicles: ${vehiclesLabel}   ·   Costs in TZS`);
  const first = x.tableHead(ws, top, MONTH_COLS, MONTH_GROUPS);
  s.lines.forEach((l, i) => x.bodyRow(ws, first + i, MONTH_COLS, monthValues(l, first + i), i % 2 === 1));
  const lastData = first + s.lines.length - 1;
  const rt = lastData + 1;
  const sum = (col: string, result: number) => fx(`SUM(${col}${first}:${col}${lastData})`, result);
  const t = s.total;
  x.totalRow(ws, rt, MONTH_COLS, [
    "",
    "",
    "Total",
    sum("D", num(t.workDays)),
    sum("E", num(t.daysUsed)),
    sum("F", num(t.daysWorkshop)),
    null,
    null,
    sum("I", num(t.kmRun)),
    null,
    sum("K", num(t.fuelL)),
    sum("L", num(t.fuel)),
    sum("M", num(t.maint)),
    sum("N", num(t.repair)),
    sum("O", num(t.misc)),
    sum("P", num(t.tyre)),
    sum("Q", num(t.carWash)),
    sum("R", num(t.total)),
    ...perKm(rt, t),
  ]);
  if (s.crashes) crashBlock(ws, rt + 2, `I${rt}`, s.crashes);
  x.finish(ws, top, first, 3);
  return { name: ws.name, first, total: rt, crashes: s.crashes ? rt + 3 : null };
}

/** Per km, availability and utilization of a monthly row (S to W). */
const perKm = (r: number, l: SheetLine): XValue[] => [
  fx(`IFERROR(L${r}/I${r},"")`, l.fuelPerKm ?? ""),
  fx(`IFERROR(K${r}/I${r}*100,"")`, l.lPer100 ?? ""),
  fx(`IFERROR(R${r}/I${r},"")`, l.costPerKm ?? ""),
  fx(`IFERROR(1-F${r}/D${r},"")`, l.availability ?? ""),
  fx(`IFERROR(E${r}/D${r},"")`, l.utilization ?? ""),
];

function monthValues(l: SheetLine, r: number): XValue[] {
  return [
    l.no,
    l.makeModel,
    l.plate,
    num(l.workDays),
    num(l.daysUsed),
    num(l.daysWorkshop),
    l.kmStart,
    l.kmEnd,
    fx(`IF(AND(ISNUMBER(G${r}),ISNUMBER(H${r})),H${r}-G${r},0)`, num(l.kmRun)),
    fx(`IF(ISNUMBER(H${r}),H${r},"")`, l.kmEnd ?? ""),
    num(l.fuelL),
    num(l.fuel),
    num(l.maint),
    num(l.repair),
    num(l.misc),
    num(l.tyre),
    num(l.carWash),
    fx(`SUM(L${r}:Q${r})`, num(l.total)),
    ...perKm(r, l),
  ];
}

/** Crashes and vehicle incidents: actual numbers, km driven, per 100,000 km (live formulas). */
function crashBlock(ws: Worksheet, row: number, kmRef: string, crashes: { label: string; actual: number; km: number; per100k: number | null }[]) {
  const heads = ["Crashes and vehicle incidents", "Actual numbers", "Total km driven", "Per 100,000 km driven"];
  const fmts = [NF.intTotal, NF.intTotal, "#,##0.00"];
  heads.forEach((h, j) => {
    const c = ws.getCell(row, j + 2);
    c.value = h;
    c.font = font({ size: 10, bold: true, color: { argb: XC.white } });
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

// ---- Several months per vehicle: Summary, Annual, Mid year ---------------------------------
// Columns: A No, B Make / Model, C Plate, D Work days, E Days used, F Days in workshop, G Km covered,
// H Average km / month, I Km reading (end), J Fuel (L), K Fuel, L Maint., M Repair, N Miscel., O Tyre,
// P Car wash, Q Total, R Fuel / km, S L / 100 km, T Maint. / km, U Repair / km, V Cost / km,
// W Availability, X Utilization.
export const midCols = (endMonth: string): XCol[] => [
  { header: "No", width: 5, align: "center" },
  { header: "Make / Model", width: 24 },
  { header: "Plate No", width: 12 },
  { header: "Work\ndays", width: 8, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Days\nused", width: 8, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Days in\nworkshop", width: 9, fmt: NF.int, totalFmt: NF.intTotal },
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
  { header: "Fuel\nper km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Fuel cons.\nL / 100 km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Maint.\nper km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Repair\nper km", width: 11, fmt: NF.rate, totalFmt: NF.rate },
  { header: "All costs\nper km", width: 12, fmt: NF.rate, totalFmt: NF.rate },
  { header: "Availability\n%", width: 11, fmt: NF.pct, totalFmt: NF.pctTotal },
  { header: "Utilization\n%", width: 11, fmt: NF.pct, totalFmt: NF.pctTotal },
];
export const MID_GROUPS: XGroup[] = [
  { label: "Vehicle", from: 1, to: 3 },
  { label: "Days", from: 4, to: 6 },
  { label: "Kilometres", from: 7, to: 9 },
  { label: "Fuel", from: 10, to: 10 },
  { label: "Running costs (TZS)", from: 11, to: 17 },
  { label: "Per km (TZS)", from: 18, to: 22 },
  { label: "Availability and use", from: 23, to: 24 },
];

/** The values of a several-month row in midCols order (for the PDF; the Excel sheet has formulas). */
export function periodValues(a: VehicleSum, no: number | string, months: number): unknown[] {
  const r = (x: number, t = 1) => (a.km > 0 ? (x / a.km) * t : null);
  return [no, a.makeModel, a.plate, a.workDays, a.daysUsed, a.daysWorkshop, a.km, months ? a.km / months : null, a.odo, a.fuelL, a.fuel, a.maint, a.repair, a.misc, a.tyre, a.carWash, a.total, r(a.fuel), r(a.fuelL, 100), r(a.maint), r(a.repair), r(a.total), availability(a), utilization(a)];
}

/** The month sheet column added up into each period column; I is the latest odometer (MAX). */
const FROM_MONTH: Record<string, string> = { D: "D", E: "E", F: "F", G: "I", I: "J", J: "K", K: "L", L: "M", M: "N", N: "O", O: "P", P: "Q" };

type Period = { title: string; covers: string; endMonth: string; sheets: MonthSheet[]; refs: MonthRef[]; cards?: boolean; withCrashes?: boolean };

/**
 * Every vehicle over several months: each figure adds up the month sheets for that vehicle (the same
 * row in every month sheet); the per-km figures and rates divide those sums.
 */
function periodSheet(x: XBook, ws: Worksheet, p: Period) {
  const cols = midCols(p.endMonth);
  const rows = sumByVehicle(p.sheets);
  const total = sumAll(rows);
  const months = p.sheets.length;
  const top = x.letterhead(ws, cols.length, p.title, p.covers);
  // Key figures (Summary only): two rows above the table, read from its Total row.
  const tableTop = p.cards ? top + 3 : top;
  const first = x.tableHead(ws, tableTop, cols, MID_GROUPS);
  const rt = first + rows.length;
  if (p.cards) cards(ws, top, rt, total, p);
  const across = (letter: string, i: number, fn: string) => `${fn}(${p.refs.map((m) => `${ref(m.name)}!${letter}${m.first + i}`).join(",")})`;
  const ratios = (r: number, a: VehicleSum): XValue[] => {
    const q = (v: number, b: number, t = 1) => div(v, b, t) ?? "";
    return [
      fx(`IFERROR(K${r}/G${r},"")`, q(a.fuel, a.km)),
      fx(`IFERROR(J${r}/G${r}*100,"")`, q(a.fuelL, a.km, 100)),
      fx(`IFERROR(L${r}/G${r},"")`, q(a.maint, a.km)),
      fx(`IFERROR(M${r}/G${r},"")`, q(a.repair, a.km)),
      fx(`IFERROR(Q${r}/G${r},"")`, q(a.total, a.km)),
      fx(`IFERROR(1-F${r}/D${r},"")`, availability(a) ?? ""),
      fx(`IFERROR(E${r}/D${r},"")`, utilization(a) ?? ""),
    ];
  };
  rows.forEach((a, i) => {
    const r = first + i;
    const m = (col: string, result: number | null, fn = "SUM") => fx(across(FROM_MONTH[col]!, i, fn), result ?? "");
    x.bodyRow(
      ws,
      r,
      cols,
      [i + 1, a.makeModel, a.plate, m("D", a.workDays), m("E", a.daysUsed), m("F", a.daysWorkshop), m("G", a.km), fx(`IFERROR(G${r}/${months},"")`, a.km / months), m("I", a.odo, "MAX"), m("J", a.fuelL), m("K", a.fuel), m("L", a.maint), m("M", a.repair), m("N", a.misc), m("O", a.tyre), m("P", a.carWash), fx(`SUM(K${r}:P${r})`, a.total), ...ratios(r, a)],
      i % 2 === 1,
    );
  });
  const last = rt - 1;
  const sum = (col: string, result: number) => fx(`SUM(${col}${first}:${col}${last})`, result);
  const t = total;
  x.totalRow(ws, rt, cols, ["", "", "Total", sum("D", t.workDays), sum("E", t.daysUsed), sum("F", t.daysWorkshop), sum("G", t.km), fx(`IFERROR(G${rt}/${months},"")`, t.km / months), null, sum("J", t.fuelL), sum("K", t.fuel), sum("L", t.maint), sum("M", t.repair), sum("N", t.misc), sum("O", t.tyre), sum("P", t.carWash), sum("Q", t.total), ...ratios(rt, t)]);
  note(ws, rt + 2, `Each figure adds up the month sheets (${p.refs.map((m) => m.name).join(", ")}) for the vehicle on that row: click a cell to see its formula.`);
  // The Summary opens at the top with its key figures in view; the others keep their headings fixed.
  x.finish(ws, tableTop, first, 3, true, !p.cards);
}

/** Key figures above the Summary table, as formulas on its Total row (rt). */
function cards(ws: Worksheet, row: number, rt: number, t: VehicleSum, p: Period) {
  const list: { label: string; formula: string; result: number | string; fmt: string }[] = [
    { label: "Km covered", formula: `G${rt}`, result: t.km, fmt: NF.intTotal },
    { label: "Running costs (TZS)", formula: `Q${rt}`, result: t.total, fmt: NF.intTotal },
    { label: "Cost per km (TZS)", formula: `V${rt}`, result: div(t.total, t.km) ?? "", fmt: NF.rate },
    { label: "Fuel L / 100 km", formula: `S${rt}`, result: div(t.fuelL, t.km, 100) ?? "", fmt: NF.rate },
    { label: "Fuel (TZS)", formula: `K${rt}`, result: t.fuel, fmt: NF.intTotal },
    { label: "Maint. + repair (TZS)", formula: `L${rt}+M${rt}`, result: t.maint + t.repair, fmt: NF.intTotal },
    { label: "Availability", formula: `W${rt}`, result: availability(t) ?? "", fmt: NF.pctTotal },
    { label: "Utilization", formula: `X${rt}`, result: utilization(t) ?? "", fmt: NF.pctTotal },
  ];
  if (p.withCrashes) {
    const crashes = p.refs.filter((m) => m.crashes !== null);
    const incidents = p.sheets.reduce((s, m) => s + (m.crashes?.[0]?.actual ?? 0), 0);
    if (crashes.length)
      list.push({
        label: "Incidents per 100,000 km",
        formula: `IFERROR(SUM(${crashes.map((m) => `${ref(m.name)}!C${m.crashes}`).join(",")})*100000/G${rt},"")`,
        result: div(incidents * 100000, t.km) ?? "",
        fmt: NF.rate,
      });
  }
  list.forEach((c, i) => {
    const col = i * 3 + 1;
    ws.mergeCells(row, col, row, col + 2);
    ws.mergeCells(row + 1, col, row + 1, col + 2);
    const l = ws.getCell(row, col);
    l.value = c.label.toUpperCase();
    l.font = font({ size: 9, bold: true, color: { argb: XC.muted } });
    l.fill = fill(XC.tint);
    l.alignment = { vertical: "middle", indent: 1 };
    const v = ws.getCell(row + 1, col);
    put(v, fx(c.formula, c.result));
    v.numFmt = c.fmt;
    v.font = font({ size: 16, bold: true, color: { argb: XC.dark } });
    v.fill = fill(XC.soft);
    v.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    for (let j = col; j <= col + 2; j++) {
      ws.getCell(row, j).border = box(XC.white);
      ws.getCell(row + 1, j).border = box(XC.white);
    }
  });
  ws.getRow(row).height = 20;
  ws.getRow(row + 1).height = 26;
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
    ? "Each month is read from its month sheet. Per-km figures of the year are the year's totals divided by the km covered. Safety: incidents recorded in Safety, per 100,000 km."
    : "Each month is read from its month sheet. Per-km figures of the year are the year's totals divided by the km covered. Safety figures are shown for all vehicles only.";

function annualSheet(x: XBook, a: Annual, withCrashes: boolean, vehiclesLabel: string, refs: Map<string, MonthRef>) {
  const ws = x.sheet(`Annual Overview ${a.year}`, argb(CHART_COLORS[2]!));
  const top = x.letterhead(ws, ANNUAL_COLS.length, `Fleet cost · Annual overview ${a.year}`, `Year: ${a.year}   ·   Vehicles: ${vehiclesLabel}`);
  const first = x.tableHead(ws, top, ANNUAL_COLS, ANNUAL_GROUPS);
  a.months.forEach((r, i) => {
    const m = refs.get(`${a.year}-${String(i + 1).padStart(2, "0")}`);
    const at = (col: string, row: number | null | undefined, result: number | null): XValue => (m && row != null ? fx(`${ref(m.name)}!${col}${row}`, result ?? "") : result);
    const crash = m?.crashes ?? null;
    x.bodyRow(
      ws,
      first + i,
      ANNUAL_COLS,
      [r.label, at("I", m?.total, r.km), at("S", m?.total, r.fuelPerKm), at("T", m?.total, r.lPer100), at("U", m?.total, r.costPerKm), at("E", crash, r.incidents), at("E", crash === null ? null : crash + 1, r.injuries), at("E", crash === null ? null : crash + 2, r.fatalities)],
      i % 2 === 1,
    );
  });
  const tv: XValue[] = [a.total.label, fx(`SUM(B${first}:B${first + 11})`, a.total.km ?? 0), a.total.fuelPerKm, a.total.lPer100, a.total.costPerKm, a.total.incidents, a.total.injuries, a.total.fatalities];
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
const monthsText = (n: number) => `${n} month${n === 1 ? "" : "s"}`;

export async function exportFleetCostWorkbook(o: FleetCostInput) {
  const x = await XBook.open("Fleet cost", o.ctx);
  const sheets = buildFleetCostSheets(o.rows, o.vehicles, monthsBetween(o.from, o.to), o.incidents, { from: o.from, to: o.to });
  const withCrashes = !!o.incidents;
  const endOf = (list: MonthSheet[]) => list[list.length - 1]?.label.split(" ")[0] ?? "";
  // The Summary comes first (the file opens on it); its formulas read the month sheets made after it.
  const summaryWs = sheets.length ? x.sheet("Summary", XC.dark) : null;
  const refs = new Map<string, MonthRef>();
  for (const s of sheets) refs.set(s.month, monthSheet(x, s, o.vehiclesLabel));
  const refsOf = (list: MonthSheet[]) => list.map((s) => refs.get(s.month)!);
  if (summaryWs)
    periodSheet(x, summaryWs, { title: "Fleet cost · Summary", covers: `Period: ${periodOf(sheets)} (${monthsText(sheets.length)})   ·   Vehicles: ${o.vehiclesLabel}   ·   Costs in TZS`, endMonth: endOf(sheets), sheets, refs: refsOf(sheets), cards: true, withCrashes });
  // Annual per vehicle when the dates run over more than one year (one year is the Summary).
  const years = [...new Set(sheets.map((s) => Number(s.month.slice(0, 4))))];
  if (years.length > 1)
    for (const year of years) {
      const part = sheets.filter((s) => Number(s.month.slice(0, 4)) === year);
      const ws = x.sheet(`Annual ${year}`, argb(CHART_COLORS[3]!));
      periodSheet(x, ws, { title: `Fleet cost · Annual ${year}`, covers: `Year ${year} (${monthsText(part.length)} in the dates chosen)   ·   Vehicles: ${o.vehiclesLabel}   ·   Costs in TZS`, endMonth: endOf(part), sheets: part, refs: refsOf(part) });
    }
  for (const m of midYears(sheets)) {
    const ws = x.sheet(`Mid Year ${m.label} ${m.year}`, argb(CHART_COLORS[1]!));
    periodSheet(x, ws, { title: `Fleet cost · Mid year report ${m.label} ${m.year}`, covers: `${m.long} ${m.year} (${monthsText(m.sheets.length)} in the dates chosen)   ·   Vehicles: ${o.vehiclesLabel}   ·   Costs in TZS`, endMonth: m.endMonth, sheets: m.sheets, refs: refsOf(m.sheets) });
  }
  for (const a of annuals(sheets, withCrashes)) annualSheet(x, a, withCrashes, o.vehiclesLabel, refs);
  if (sheets.length) graphsSheet(x, sheets, withCrashes, o.vehiclesLabel);
  await x.save(o.filename);
}
