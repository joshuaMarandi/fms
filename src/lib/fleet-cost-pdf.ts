"use client";

import type { CellHookData, RowInput, UserOptions } from "jspdf-autotable";
import { BRAND, openPdf, pdfCards, PDF_CONT_TOP, PDF_M, pdfFooters, pdfLetterhead, pdfPageHeader, pdfSection, safeName, stamp, tableStyles, type Pdf } from "@/lib/export";
import { buildFleetCostSheets, monthsBetween, type MonthSheet, type SheetLine } from "@/lib/fleet-cost-sheet";
import { annuals, availability, div, fleetCostCharts, midYears, periodOf, sumAll, sumByVehicle, utilization, type AnnualRow, type VehicleSum } from "@/lib/fleet-cost-summary";
import { ANNUAL_COLS, ANNUAL_GROUPS, annualNote, MID_GROUPS, midCols, MONTH_COLS, MONTH_GROUPS, periodValues, type FleetCostInput } from "@/lib/fleet-cost-workbook";
import { renderChart } from "@/lib/xlsx-charts";
import { NF, type XCol, type XGroup } from "@/lib/xlsx-design";
import { sentenceCase } from "@/lib/sentence-case";

/**
 * The fleet cost report as a PDF with the same columns as the Excel workbook, in this order: the
 * summary (key figures, then every vehicle once with its months added up), then every record: one
 * page per month (with crashes per 100,000 km), Mid year Jan-Jun and Jul-Dec, Annual overview and
 * the graphs. Landscape A4, costs in TZS.
 */

type Kind = "text" | "int" | "one" | "rate" | "pct";
const kindOf = (c: XCol): Kind => (c.fmt === NF.pct ? "pct" : c.fmt === NF.rate ? "rate" : c.fmt === NF.one ? "one" : c.fmt ? "int" : "text");

/** A figure as the Excel sheet shows it; in body rows zero is left empty. */
function cell(kind: Kind, v: unknown, hideZero: boolean): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v !== "number") return String(v);
  if (kind === "text") return String(v);
  if (hideZero && v === 0) return "";
  if (kind === "pct") return `${(v * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const d = kind === "rate" ? 2 : kind === "one" ? 1 : 0;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** The compact header on every page after the first (the first has the letterhead). */
const contHeader = (doc: Pdf, title: string, ctx: FleetCostInput["ctx"]) => {
  if (doc.getCurrentPageInfo().pageNumber > 1) pdfPageHeader(doc, title, ctx);
};

const W = (doc: Pdf) => doc.internal.pageSize.getWidth();
const H = (doc: Pdf) => doc.internal.pageSize.getHeight();

const section = pdfSection;

/** Head rows: group band (dark) and the headings (green). */
function head(cols: XCol[], groups: XGroup[]): RowInput[] {
  return [groups.map((g) => ({ content: g.label, colSpan: g.to - g.from + 1 })), cols.map((c) => sentenceCase(c.header))];
}

function table(doc: Pdf, autoTable: (d: Pdf, o: UserOptions) => void, startY: number, title: string, cols: XCol[], groups: XGroup[], body: string[][], foot: string[] | null, ctx: FleetCostInput["ctx"], fontSize = 6.6) {
  const kinds = cols.map(kindOf);
  autoTable(doc, {
    startY,
    head: head(cols, groups),
    body,
    foot: foot ? [foot] : undefined,
    showFoot: "lastPage",
    ...tableStyles,
    styles: { ...tableStyles.styles, fontSize, cellPadding: { top: 2.6, right: 3, bottom: 2.6, left: 3 } },
    headStyles: { ...tableStyles.headStyles, fontSize: fontSize - 0.2 },
    columnStyles: Object.fromEntries(kinds.map((k, i) => [i, k === "text" ? (i === 0 ? { halign: "center" as const } : {}) : { halign: "right" as const }])),
    margin: { left: PDF_M, right: PDF_M, top: PDF_CONT_TOP, bottom: 40 },
    didParseCell: (d: CellHookData) => {
      if (d.section === "head" && d.row.index === 0) {
        d.cell.styles.fillColor = BRAND.dark;
        d.cell.styles.fontSize = fontSize;
      } else if (d.section === "foot") {
        d.cell.styles.halign = kinds[d.column.index] === "text" ? "left" : "right";
      }
    },
    didDrawCell: (d: CellHookData) => {
      if (d.section === "foot") {
        d.doc.setDrawColor(...BRAND.primary);
        d.doc.setLineWidth(1.1);
        d.doc.line(d.cell.x, d.cell.y, d.cell.x + d.cell.width, d.cell.y);
        d.doc.setLineWidth(0.4);
        d.doc.line(d.cell.x, d.cell.y + d.cell.height - 1.6, d.cell.x + d.cell.width, d.cell.y + d.cell.height - 1.6);
        d.doc.line(d.cell.x, d.cell.y + d.cell.height, d.cell.x + d.cell.width, d.cell.y + d.cell.height);
      }
    },
    didDrawPage: () => contHeader(doc, title, ctx),
  });
  return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

const monthKeys: (keyof SheetLine)[] = ["no", "makeModel", "plate", "workDays", "daysUsed", "daysWorkshop", "kmStart", "kmEnd", "kmRun", "odometer", "fuelL", "fuel", "maint", "repair", "misc", "tyre", "carWash", "total", "fuelPerKm", "lPer100", "costPerKm", "availability", "utilization"];

const fmtInt = (v: number) => Math.round(v).toLocaleString("en-US");
const fmtRate = (v: number | null) => (v === null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtPct = (v: number | null) => (v === null ? "—" : `${(v * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

export async function exportFleetCostPdf(o: FleetCostInput) {
  const { doc, autoTable, logo } = await openPdf(true, o.ctx);
  const sheets = buildFleetCostSheets(o.rows, o.vehicles, monthsBetween(o.from, o.to), o.incidents, { from: o.from, to: o.to });
  const withCrashes = !!o.incidents;
  const printedAt = stamp();
  const title = "Fleet cost";
  const covers = `Period: ${periodOf(sheets)}   ·   Vehicles: ${o.vehiclesLabel}   ·   Costs in TZS`;
  let y = pdfLetterhead(doc, logo, title, covers, printedAt, o.ctx);
  let firstPage = true;
  const newPage = () => {
    if (firstPage) {
      firstPage = false;
      return y;
    }
    doc.addPage();
    pdfPageHeader(doc, title, o.ctx);
    return PDF_CONT_TOP;
  };

  // Summary: the key figures, then every vehicle once with all its months added up.
  if (sheets.length) {
    const rows = sumByVehicle(sheets);
    const t = sumAll(rows);
    const incidents = sheets.reduce((s, m) => s + (m.crashes?.[0]?.actual ?? 0), 0);
    y = section(doc, newPage(), "Summary", `Period: ${periodOf(sheets)} (${sheets.length} month${sheets.length === 1 ? "" : "s"})   ·   Vehicles: ${o.vehiclesLabel}   ·   Costs in TZS`);
    y = pdfCards(doc, y, [
      { label: "Km covered", value: fmtInt(t.km) },
      { label: "Running costs (TZS)", value: fmtInt(t.total) },
      { label: "Cost per km (TZS)", value: fmtRate(div(t.total, t.km)) },
      { label: "Fuel L / 100 km", value: fmtRate(div(t.fuelL, t.km, 100)) },
      { label: "Fuel (TZS)", value: fmtInt(t.fuel), sub: `${fmtInt(t.fuelL)} L` },
      { label: "Maint. + repair (TZS)", value: fmtInt(t.maint + t.repair), sub: `Maint. ${fmtInt(t.maint)} · Repair ${fmtInt(t.repair)}` },
      { label: "Availability", value: fmtPct(availability(t)), sub: `${fmtInt(t.daysWorkshop)} days in workshop` },
      { label: "Utilization", value: fmtPct(utilization(t)), sub: `${fmtInt(t.daysUsed)} of ${fmtInt(t.workDays)} work days` },
      ...(withCrashes ? [{ label: "Incidents per 100,000 km", value: fmtRate(div(incidents * 100000, t.km)), sub: `${incidents} incident${incidents === 1 ? "" : "s"}` }] : []),
      { label: "Vehicles", value: fmtInt(rows.length) },
    ]);
    const cols = midCols(sheets[sheets.length - 1]!.label.split(" ")[0]!);
    const kinds = cols.map(kindOf);
    const body = rows.map((a, i) => periodValues(a, i + 1, sheets.length).map((v, j) => cell(kinds[j]!, v, true)));
    const foot = periodValues(t, "", sheets.length).map((v, j) => cell(kinds[j]!, j === 8 ? null : v, false));
    table(doc, autoTable, y + 2, title, cols, MID_GROUPS, body, foot, o.ctx, 6.2);
  }

  // Monthly reports.
  const mk = MONTH_COLS.map(kindOf);
  for (const s of sheets) {
    y = section(doc, newPage(), `Monthly report · ${s.label}`, `${s.lines.length} vehicle${s.lines.length === 1 ? "" : "s"}   ·   Vehicles: ${o.vehiclesLabel}`);
    const body = s.lines.map((l) => monthKeys.map((k, i) => cell(mk[i]!, l[k], true)));
    const foot = monthKeys.map((k, i) => cell(mk[i]!, s.total[k], false));
    y = table(doc, autoTable, y, title, MONTH_COLS, MONTH_GROUPS, body, foot, o.ctx, 6.2);
    if (s.crashes) y = crashTable(doc, autoTable, y + 12, title, s, o.ctx);
  }

  // Mid year Jan-Jun and Jul-Dec.
  for (const m of midYears(sheets)) {
    const cols = midCols(m.endMonth);
    const kinds = cols.map(kindOf);
    const months = m.sheets.length;
    const vals = (a: VehicleSum, no: number | string): unknown[] => periodValues(a, no, months);
    y = section(doc, newPage(), `Mid year report · ${m.label} ${m.year}`, `${m.long} ${m.year}, ${months} month${months === 1 ? "" : "s"} in the dates chosen   ·   Vehicles: ${o.vehiclesLabel}`);
    const body = m.rows.map((a, i) => vals(a, i + 1).map((v, j) => cell(kinds[j]!, v, true)));
    const foot = vals(m.total, "").map((v, j) => cell(kinds[j]!, j === 8 ? null : v, false));
    table(doc, autoTable, y, title, cols, MID_GROUPS, body, foot, o.ctx, 6.2);
  }

  // Annual overview.
  const ak = ANNUAL_COLS.map(kindOf);
  const av = (r: AnnualRow) => [r.label, r.km, r.fuelPerKm, r.lPer100, r.costPerKm, r.incidents, r.injuries, r.fatalities];
  for (const a of annuals(sheets, withCrashes)) {
    y = section(doc, newPage(), `Annual overview · ${a.year}`, `Year ${a.year}   ·   Vehicles: ${o.vehiclesLabel}`);
    const end = table(doc, autoTable, y, title, ANNUAL_COLS, ANNUAL_GROUPS, a.months.map((r) => av(r).map((v, j) => cell(ak[j]!, v, false))), av(a.total).map((v, j) => cell(ak[j]!, v, false)), o.ctx, 8);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(...BRAND.muted);
    doc.text(annualNote(withCrashes), PDF_M, end + 14);
  }

  // Graphs: four to a page, two by two.
  const charts = fleetCostCharts(sheets, withCrashes);
  const gap = 14;
  const cw = (W(doc) - 2 * PDF_M - gap) / 2;
  const ch = (cw * 420) / 900;
  charts.forEach((spec, i) => {
    const slot = i % 4;
    if (slot === 0) {
      y = section(doc, newPage(), "Graphs", `Period: ${periodOf(sheets)}   ·   Vehicles: ${o.vehiclesLabel}`);
      if (y + 2 * ch + gap > H(doc) - 40) y = PDF_CONT_TOP;
    }
    const img = renderChart(spec);
    const x = PDF_M + (slot % 2) * (cw + gap);
    const top = y + Math.floor(slot / 2) * (ch + gap);
    doc.setDrawColor(...BRAND.line);
    doc.setLineWidth(0.6);
    doc.roundedRect(x - 0.5, top - 0.5, cw + 1, ch + 1, 4, 4, "S");
    doc.addImage(`data:image/png;base64,${img.base64}`, "PNG", x, top, cw, ch);
  });

  pdfFooters(doc, printedAt, o.ctx);
  doc.save(`${safeName(o.filename)}.pdf`);
}

/** Crashes and vehicle incidents under a month. */
function crashTable(doc: Pdf, autoTable: (d: Pdf, o: UserOptions) => void, startY: number, title: string, s: MonthSheet, ctx: FleetCostInput["ctx"]) {
  autoTable(doc, {
    startY,
    head: [["Crashes and vehicle incidents", "Actual numbers", "Total km driven", "Per 100,000 km driven"]],
    body: s.crashes!.map((k) => [k.label, k.actual.toLocaleString("en-US"), k.km.toLocaleString("en-US"), k.per100k === null ? "" : k.per100k.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })]),
    ...tableStyles,
    styles: { ...tableStyles.styles, fontSize: 7.5 },
    headStyles: { ...tableStyles.headStyles, fillColor: BRAND.dark },
    columnStyles: { 0: { cellWidth: 190 }, 1: { halign: "right", cellWidth: 80 }, 2: { halign: "right", cellWidth: 90 }, 3: { halign: "right", cellWidth: 110 } },
    tableWidth: 470,
    rowPageBreak: "avoid",
    margin: { left: PDF_M, right: PDF_M, top: PDF_CONT_TOP, bottom: 40 },
    didDrawPage: () => contHeader(doc, title, ctx),
  });
  return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}
