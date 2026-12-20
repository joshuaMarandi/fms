"use client";

import type { Worksheet } from "exceljs";
import { XBook, XC, NF, colLetter, fx, fill, font, box, put, type XCol, type XValue } from "@/lib/xlsx-design";
import type { DocContext } from "@/lib/export";
import { hoursOf, summaryOf, type TsDay, type TsEmployee } from "@/lib/timesheet-summary";
import { shiftName, type CompanyShift } from "@/lib/shifts";

export type { TsDay, TsEmployee };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const hhmm = (v: string | null) => (v ? String(v).slice(0, 5) : "");
const dateOf = (iso: string) => new Date(`${iso}T00:00:00Z`);
import { t } from "@/i18n";

/**
 * The timesheet workbook of one month: a "Timesheet summary" tab first (letterhead, then one line per
 * employee), then one tab per employee with their days and a Total (Hrs) row.
 */

export const SUMMARY_COLS: XCol[] = [
  { header: "Name of employee", width: 26 },
  { header: "Position", width: 20 },
  { header: "Normal days worked", width: 12, fmt: NF.int, totalFmt: NF.intTotal, align: "center" },
  { header: "Public holidays worked", width: 12, fmt: NF.int, totalFmt: NF.intTotal, align: "center" },
  { header: "Night days worked", width: 12, fmt: NF.int, totalFmt: NF.intTotal, align: "center" },
  { header: "Normal overtime hours worked", width: 13, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
  { header: "Public holidays overtime hours worked", width: 14, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
  { header: "Night hours worked", width: 12, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
  { header: "Meal allowance days", width: 12, fmt: NF.int, totalFmt: NF.intTotal, align: "center" },
  { header: "Meal allowances", width: 15, fmt: NF.int, totalFmt: NF.intTotal },
  { header: "Compensated off day hours", width: 13, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
];

export const DAY_COLS: XCol[] = [
  { header: "Date", width: 13, fmt: "dd mmm yyyy", align: "left" },
  { header: "Day", width: 8, align: "center" },
  { header: "Day type", width: 20 },
  { header: "Shift", width: 11, align: "center" },
  { header: "Time in", width: 9, align: "center" },
  { header: "Break from", width: 9, align: "center" },
  { header: "Break to", width: 9, align: "center" },
  { header: "Time out", width: 10, align: "center" },
  { header: "Total working hours", width: 12, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
  { header: "Normal overtime hours", width: 12, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
  { header: "Special overtime hours", width: 12, fmt: NF.rate, totalFmt: "#,##0.00", align: "center" },
];

/** A labelled input cell above a table (for example the meal allowance per day). */
function inputCell(ws: Worksheet, row: number, label: string, value: number, fmt: string) {
  const l = ws.getCell(row, 1);
  l.value = label;
  l.font = font({ bold: true, color: { argb: XC.dark } });
  l.alignment = { vertical: "middle" };
  const c = ws.getCell(row, 3);
  c.value = value;
  c.numFmt = fmt;
  c.font = font({ bold: true, color: { argb: XC.dark } });
  c.fill = fill("FFFFF2CC");
  c.border = box(XC.primary);
  c.alignment = { horizontal: "right", vertical: "middle" };
  ws.getRow(row).height = 18;
}

/** Cards across the sheet: a label row over a big value row, each card over the columns given. */
function cards(ws: Worksheet, row: number, list: { from: number; to: number; label: string; value: XValue }[]) {
  for (const c of list) {
    ws.mergeCells(row, c.from, row, c.to);
    ws.mergeCells(row + 1, c.from, row + 1, c.to);
    const l = ws.getCell(row, c.from);
    l.value = c.label.toUpperCase();
    l.font = font({ size: 9, bold: true, color: { argb: XC.muted } });
    l.fill = fill(XC.tint);
    l.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    const v = ws.getCell(row + 1, c.from);
    put(v, c.value);
    v.numFmt = '#,##0.00" h"';
    v.font = font({ size: 16, bold: true, color: { argb: XC.dark } });
    v.fill = fill(XC.soft);
    v.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
    for (let j = c.from; j <= c.to; j++) {
      ws.getCell(row, j).border = box(XC.white);
      ws.getCell(row + 1, j).border = box(XC.white);
    }
  }
  ws.getRow(row).height = 22;
  ws.getRow(row + 1).height = 28;
  ws.getRow(row + 2).height = 8;
}

/** One employee's lines (recorded days and approved leave, by date): the date, then the other columns. */
export function dayLines(e: TsEmployee, shifts: CompanyShift[]) {
  const rows = [
    ...e.days.map((d) => ({ date: d.work_date, d, leave: "" })),
    ...e.leave.map((l) => ({ date: l.date, d: null as TsDay | null, leave: l.category })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return rows.map((r) => {
    const d = r.d;
    const h = d ? hoursOf(d) : null;
    const type = d ? t(`expenses.timesheet.day_type.${d.day_type}`) : `On leave${r.leave ? ` (${r.leave})` : ""}`;
    return {
      date: r.date,
      cells: [
        dateOf(r.date).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
        type,
        d && h?.total ? shiftName(d.shift, shifts) : "",
        d ? hhmm(d.time_in) : "",
        d ? hhmm(d.break_from) : "",
        d ? hhmm(d.break_to) : "",
        d ? hhmm(d.time_out) : "",
        h?.total ?? 0,
        h?.ot ?? 0,
        h?.special ?? 0,
      ] as (string | number)[],
    };
  });
}

function employeeSheet(x: XBook, e: TsEmployee, period: string, shifts: CompanyShift[]) {
  const ws = x.sheet(e.name, XC.primary);
  const covers = [period, e.employmentNumber ? `Employee no ${e.employmentNumber}` : "", e.position].filter(Boolean).join("   ·   ");
  const top = x.letterhead(ws, DAY_COLS.length, `Timesheet · ${e.name}`, covers);
  // Key figures first, for quick decisions; the table starts under them.
  const head = top + 3;
  const first = x.tableHead(ws, head, DAY_COLS);
  const rows = dayLines(e, shifts);
  rows.forEach((r, i) => x.bodyRow(ws, first + i, DAY_COLS, [dateOf(r.date), ...r.cells], i % 2 === 1));
  const last = first + rows.length - 1;
  const totalAt = first + rows.length;
  const sum = (col: number, pick: (h: ReturnType<typeof hoursOf>) => number) => {
    const L = colLetter(col);
    const v = e.days.reduce((s, d) => s + pick(hoursOf(d)), 0);
    return rows.length ? fx(`SUM(${L}${first}:${L}${last})`, v) : 0;
  };
  x.totalRow(ws, totalAt, DAY_COLS, ["", "", "", "", "", "", "", "Total (Hrs)", sum(9, (h) => h.total), sum(10, (h) => h.ot), sum(11, (h) => h.special)]);
  ws.getCell(totalAt, 8).alignment = { horizontal: "right", vertical: "middle" };
  const tot = (pick: (h: ReturnType<typeof hoursOf>) => number) => e.days.reduce((s, d) => s + pick(hoursOf(d)), 0);
  cards(ws, top, [
    { from: 1, to: 3, label: "Total working hours", value: fx(`I${totalAt}`, tot((h) => h.total)) },
    { from: 4, to: 7, label: "Normal overtime hours", value: fx(`J${totalAt}`, tot((h) => h.ot)) },
    { from: 8, to: 11, label: "Special overtime hours", value: fx(`K${totalAt}`, tot((h) => h.special)) },
  ]);
  x.finish(ws, head, first, 1);
}

/** The period's label: "December 2026" for a whole month, else "1 Dec 2026 to 15 Jan 2027". */
export function periodLabel(from: string, to: string) {
  const last = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate();
  if (from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01") && Number(to.slice(8, 10)) === last) return monthLabel(from.slice(0, 7));
  const f = (iso: string) => dateOf(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${f(from)} to ${f(to)}`;
}

export async function exportTimesheetWorkbook(o: { period: string; employees: TsEmployee[]; shifts: CompanyShift[]; ctx: DocContext; mealRate?: number; filename: string }) {
  const x = await XBook.open("Timesheet", o.ctx);
  const employees = [...o.employees].sort((a, b) => a.name.localeCompare(b.name));

  // Summary first: the file opens on it.
  const ws = x.sheet("Timesheet summary", XC.dark);
  const head = x.letterhead(ws, SUMMARY_COLS.length, "Timesheet summary", `${o.period}   ·   ${employees.length} employee${employees.length === 1 ? "" : "s"}`);
  // The meal allowance per day: change it here and the Meal allowances column follows.
  const rateRow = head;
  inputCell(ws, rateRow, "Meal allowance per day (TZS)", o.mealRate ?? 20000, NF.intTotal);
  const note = ws.getCell(rateRow, 4);
  note.value = "Meal allowance days = night days + weekend days worked.  Meal allowances (TZS) = days × the amount per day.";
  note.font = font({ size: 9, italic: true, color: { argb: XC.muted } });
  ws.getRow(rateRow + 1).height = 8;
  const tableTop = rateRow + 2;
  const first = x.tableHead(ws, tableTop, SUMMARY_COLS);
  const rate = `$C$${rateRow}`;
  employees.forEach((e, i) => {
    const s = summaryOf(e);
    const r = first + i;
    x.bodyRow(
      ws,
      r,
      SUMMARY_COLS,
      [e.name, e.position, s.normalDays, s.holidayDays, s.nightDays, s.normalOt, s.holidayOt, s.nightHours, s.mealDays, fx(`${rate}*I${r}`, s.mealDays * (o.mealRate ?? 20000)), s.offDayHours],
      i % 2 === 1,
    );
    ws.getCell(r, 1).font = font({ bold: true });
  });
  const last = first + employees.length - 1;
  if (employees.length) {
    const totals = SUMMARY_COLS.map((c, i) => {
      if (i === 0) return "Total";
      if (i === 1) return "";
      const L = colLetter(i + 1);
      return { formula: `SUM(${L}${first}:${L}${last})` };
    });
    x.totalRow(ws, last + 1, SUMMARY_COLS, totals);
  }
  x.finish(ws, tableTop, first, 1);

  // Then one tab per employee with days in the month.
  for (const e of employees) if (e.days.length || e.leave.length) employeeSheet(x, e, o.period, o.shifts);
  await x.save(o.filename);
}
