"use client";

import type { CellHookData, RowInput, UserOptions } from "jspdf-autotable";
import { BRAND, openPdf, PDF_CONT_TOP, PDF_M, pdfFooters, pdfLetterhead, pdfPageHeader, safeName, stamp, tableStyles, type Pdf } from "@/lib/export";
import { buildFleetCostSheets, monthsBetween, type MonthSheet, type SheetLine } from "@/lib/fleet-cost-sheet";
import { annuals, fleetCostCharts, midYears, periodOf, type AnnualRow, type VehicleSum } from "@/lib/fleet-cost-summary";
import { ANNUAL_COLS, ANNUAL_GROUPS, annualNote, MID_GROUPS, midCols, MONTH_COLS, MONTH_GROUPS, type FleetCostInput } from "@/lib/fleet-cost-workbook";
import { renderChart } from "@/lib/xlsx-charts";
import { NF, type XCol, type XGroup } from "@/lib/xlsx-design";

/**
 * The fleet cost report as a PDF with the same look and content as the Excel workbook: the
 * letterhead, one page per month (with crashes per 100,000 km), Mid year Jan-Jun and Jul-Dec,
 * Annual overview and the graphs. Landscape A4, costs in TZS.
 */

type Kind = "text" | "int" | "one" | "rate";
const kindOf = (c: XCol): Kind => (c.fmt === NF.rate ? "rate" : c.fmt === NF.one ? "one" : c.fmt ? "int" : "text");

/** A figure as the Excel sheet shows it; in body rows zero is left empty. */
function cell(kind: Kind, v: unknown, hideZero: boolean): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v !== "number") return String(v);
  if (kind === "text") return String(v);
  if (hideZero && v === 0) return "";
  const d = kind === "rate" ? 2 : kind === "one" ? 1 : 0;
  return v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** The compact header on every page after the first (the first has the letterhead). */
const contHeader = (doc: Pdf, title: string, ctx: FleetCostInput["ctx"]) => {
  if (doc.getCurrentPageInfo().pageNumber > 1) pdfPageHeader(doc, title, ctx);
};

const W = (doc: Pdf) => doc.internal.pageSize.getWidth();
const H = (doc: Pdf) => doc.internal.pageSize.getHeight();

/** A section heading: a green marker, the title and a muted line under it. Returns where the table starts. */
function section(doc: Pdf, y: number, title: string, sub: string) {
  doc.setFillColor(...BRAND.primary);
  doc.rect(PDF_M, y, 4, 22, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...BRAND.dark);
  doc.text(title, PDF_M + 11, y + 9);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...BRAND.muted);
  doc.text(sub, PDF_M + 11, y + 20);
  return y + 30;
}

/** Head rows: group band (dark), optional code row (tint) and the headings (green). */
function head(cols: XCol[], groups: XGroup[], withCodes: boolean): RowInput[] {
  const rows: RowInput[] = [groups.map((g) => ({ content: g.label, colSpan: g.to - g.from + 1 }))];
  if (withCodes) rows.push(cols.map((c) => c.code ?? ""));
  rows.push(cols.map((c) => c.header));
  return rows;
}

function table(doc: Pdf, autoTable: (d: Pdf, o: UserOptions) => void, startY: number, title: string, cols: XCol[], groups: XGroup[], withCodes: boolean, body: string[][], foot: string[] | null, ctx: FleetCostInput["ctx"], fontSize = 6.6) {
  const kinds = cols.map(kindOf);
  autoTable(doc, {
    startY,
    head: head(cols, groups, withCodes),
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
      } else if (d.section === "head" && withCodes && d.row.index === 1) {
        d.cell.styles.fillColor = BRAND.tint;
        d.cell.styles.textColor = BRAND.muted;
        d.cell.styles.fontStyle = "italic";
        d.cell.styles.fontSize = fontSize - 1;
        d.cell.styles.cellPadding = 1.6;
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

const monthKeys: (keyof SheetLine)[] = ["no", "makeModel", "plate", "kmStart", "kmEnd", "kmRun", "odometer", "fuelL", "fuel", "maint", "repair", "misc", "tyre", "carWash", "total", "fuelPerKm", "lPer100", "costPerKm"];

export async function exportFleetCostPdf(o: FleetCostInput) {
  const { doc, autoTable, logo } = await openPdf(true, o.ctx);
  const sheets = buildFleetCostSheets(o.rows, o.vehicles, monthsBetween(o.from, o.to), o.incidents);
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

  // Monthly reports.
  const mk = MONTH_COLS.map(kindOf);
  for (const s of sheets) {
    y = section(doc, newPage(), `Monthly report · ${s.label}`, `${s.lines.length} vehicle${s.lines.length === 1 ? "" : "s"}   ·   Vehicles: ${o.vehiclesLabel}`);
    const body = s.lines.map((l) => monthKeys.map((k, i) => cell(mk[i]!, l[k], true)));
    const foot = monthKeys.map((k, i) => cell(mk[i]!, s.total[k], false));
    y = table(doc, autoTable, y, title, MONTH_COLS, MONTH_GROUPS, true, body, foot, o.ctx);
    if (s.crashes) y = crashTable(doc, autoTable, y + 12, title, s, o.ctx);
  }

  // Mid year Jan-Jun and Jul-Dec.
  for (const m of midYears(sheets)) {
    const cols = midCols(m.endMonth);
    const kinds = cols.map(kindOf);
    const months = m.sheets.length;
    const vals = (a: VehicleSum, no: number | string): unknown[] => {
      const r = (x: number, t = 1) => (a.km > 0 ? (x / a.km) * t : null);
      return [no, a.makeModel, a.plate, a.km, a.km / months, a.odo, a.fuelL, a.fuel, a.maint, a.repair, a.misc, a.tyre, a.carWash, a.total, r(a.fuel), r(a.fuelL, 100), r(a.maint), r(a.repair), r(a.total)];
    };
    y = section(doc, newPage(), `Mid year report · ${m.label} ${m.year}`, `${m.long} ${m.year}, ${months} month${months === 1 ? "" : "s"} in the dates chosen   ·   Vehicles: ${o.vehiclesLabel}`);
    const body = m.rows.map((a, i) => vals(a, i + 1).map((v, j) => cell(kinds[j]!, v, true)));
    const foot = vals(m.total, "").map((v, j) => cell(kinds[j]!, j === 5 ? null : v, false));
    table(doc, autoTable, y, title, cols, MID_GROUPS, false, body, foot, o.ctx, 6.4);
  }

  // Annual overview.
  const ak = ANNUAL_COLS.map(kindOf);
  const av = (r: AnnualRow) => [r.label, r.km, r.fuelPerKm, r.lPer100, r.costPerKm, r.incidents, r.injuries, r.fatalities];
  for (const a of annuals(sheets, withCrashes)) {
    y = section(doc, newPage(), `Annual overview · ${a.year}`, `Year ${a.year}   ·   Vehicles: ${o.vehiclesLabel}`);
    const end = table(doc, autoTable, y, title, ANNUAL_COLS, ANNUAL_GROUPS, false, a.months.map((r) => av(r).map((v, j) => cell(ak[j]!, v, false))), av(a.total).map((v, j) => cell(ak[j]!, v, false)), o.ctx, 8);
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
