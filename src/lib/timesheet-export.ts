"use client";

import { createClient } from "@/lib/supabase/client";
import { BRAND, PDF_CONT_TOP, PDF_M, openPdf, pdfCards, pdfFooters, pdfLetterhead, pdfPageHeader, pdfSection, safeName, stamp, tableStyles, type DocContext } from "@/lib/export";
import { DAY_COLS, SUMMARY_COLS, dayLines, type TsDay, type TsEmployee } from "@/lib/timesheet-workbook";
import { hoursOf, summaryOf } from "@/lib/timesheet-summary";
import { DEFAULT_SHIFTS, type CompanyShift } from "@/lib/shifts";
import { sentenceCase } from "@/lib/sentence-case";

export type ExportPerson = { id: string; name: string; position: string; employmentNumber: string };

type DayRow = TsDay & { timesheet: { employee_id: string | null; employee_name: string; employment_number: string | null; job_title: string | null } };
type LeaveRow = { employee_id: string | null; date_from: string; date_to: string; category: { name?: string } | null };

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** The company's shifts (names and times), for the browser. */
export async function loadShiftsClient(): Promise<CompanyShift[]> {
  const { data } = await createClient().from("company_shifts").select("code, name, time_from, time_to, break_from, break_to, allowance_tzs, sort_order").is("deleted_at", null).order("sort_order");
  const rows = (data ?? []) as unknown as CompanyShift[];
  return rows.length ? rows : DEFAULT_SHIFTS;
}

/**
 * Every employee's timesheet days from..to, with their approved leave on days not recorded. People given
 * are listed even without days; one employee (employeeId) or one driver (driverId) narrows it.
 */
export async function loadTimesheetEmployees(o: { from: string; to: string; people?: ExportPerson[]; employeeId?: string; driverId?: string }): Promise<TsEmployee[]> {
  const supabase = createClient();
  // Days a page at a time (the server returns at most 1,000 rows per request), so a long period is complete.
  const dayPage = (offset: number) => {
    let q = supabase
    .from("timesheet_days")
    .select("work_date, day_type, shift, time_in, break_from, break_to, time_out, total_hours, overtime_hours, special_overtime_hours, timesheet:timesheets!inner(employee_id, employee_name, employment_number, job_title, driver_id, deleted_at)")
    .is("timesheet.deleted_at", null)
    .is("deleted_at", null)
    .gte("work_date", o.from)
    .lte("work_date", o.to)
    .order("work_date")
    .order("id")
    .range(offset, offset + 999);
    if (o.employeeId) q = q.eq("timesheet.employee_id", o.employeeId);
    if (o.driverId) q = q.eq("timesheet.driver_id", o.driverId);
    return q;
  };
  async function allDays() {
    const out: unknown[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await dayPage(offset);
      if (error) return { data: null, error };
      out.push(...(data ?? []));
      if (!data || data.length < 1000) return { data: out, error: null };
    }
  }
  let lq = supabase.from("leave_requests").select("employee_id, date_from, date_to, category:leave_categories(name)").in("status", ["approved", "completed"]).is("deleted_at", null).lte("date_from", o.to).gte("date_to", o.from);
  if (o.employeeId) lq = lq.eq("employee_id", o.employeeId);
  const [{ data: days, error }, { data: leave }] = await Promise.all([allDays(), lq.limit(5000)]);
  if (error) throw error;

  const byKey = new Map<string, TsEmployee>();
  const get = (key: string, name: string, position = "", employmentNumber = "") => {
    let e = byKey.get(key);
    if (!e) {
      e = { key, name, position, employmentNumber, days: [], leave: [] };
      byKey.set(key, e);
    }
    e.position ||= position;
    e.employmentNumber ||= employmentNumber;
    return e;
  };
  if (!o.driverId) for (const p of o.people ?? []) if (!o.employeeId || p.id === o.employeeId) get(p.id, p.name, p.position, p.employmentNumber);
  for (const d of (days ?? []) as unknown as DayRow[]) {
    const s = d.timesheet;
    get(s.employee_id ?? `name:${s.employee_name}`, s.employee_name, s.job_title ?? "", s.employment_number ?? "").days.push(d);
  }
  for (const l of (leave ?? []) as unknown as LeaveRow[]) {
    const e = l.employee_id ? byKey.get(l.employee_id) : undefined;
    if (!e) continue;
    const recorded = new Set(e.days.map((d) => d.work_date));
    for (let d = l.date_from < o.from ? o.from : l.date_from; d <= (l.date_to > o.to ? o.to : l.date_to); d = nextDay(d)) {
      if (!recorded.has(d) && !e.leave.some((x) => x.date === d)) e.leave.push({ date: d, category: l.category?.name ?? "" });
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const n2 = (v: number) => (v ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "");
const n0 = (v: number) => (v ? v.toLocaleString("en-US") : "");
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** The same as the Excel: the summary of every employee first, then each employee's days and Total (Hrs). */
export async function exportTimesheetPdf(o: { period: string; employees: TsEmployee[]; shifts: CompanyShift[]; ctx: DocContext; mealRate?: number; filename: string }) {
  const rate = o.mealRate ?? 20000;
  const employees = [...o.employees].sort((a, b) => a.name.localeCompare(b.name));
  const { doc, autoTable, logo } = await openPdf(true, o.ctx);
  const title = "Timesheet summary";
  const printedAt = stamp();
  const margin = { left: PDF_M, right: PDF_M, top: PDF_CONT_TOP, bottom: 40 };
  const right = { halign: "right" as const };
  const center = { halign: "center" as const };
  const y = pdfLetterhead(doc, logo, title, `${o.period}   ·   ${employees.length} employee${employees.length === 1 ? "" : "s"}   ·   Meal allowance TZS ${rate.toLocaleString("en-US")} per day`, printedAt, o.ctx);

  const sums = employees.map((e) => ({ e, s: summaryOf(e) }));
  const total = (pick: (s: ReturnType<typeof summaryOf>) => number) => sums.reduce((a, x) => a + pick(x.s), 0);
  autoTable(doc, {
    startY: y,
    head: [SUMMARY_COLS.map((c) => sentenceCase(c.header))],
    body: sums.map(({ e, s }) => [e.name, e.position, n0(s.normalDays), n0(s.holidayDays), n0(s.nightDays), n2(s.normalOt), n2(s.holidayOt), n2(s.nightHours), n0(s.mealDays), n0(s.mealDays * rate), n2(s.offDayHours)]),
    foot: [
      ["Total", "", n0(total((s) => s.normalDays)), n0(total((s) => s.holidayDays)), n0(total((s) => s.nightDays)), n2(total((s) => s.normalOt)), n2(total((s) => s.holidayOt)), n2(total((s) => s.nightHours)), n0(total((s) => s.mealDays)), n0(total((s) => s.mealDays) * rate), n2(total((s) => s.offDayHours))].map((content, i) => ({
        content,
        styles: i < 2 ? {} : i === 9 ? right : center,
      })),
    ],
    showFoot: "lastPage",
    ...tableStyles,
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 120 }, 1: { cellWidth: 80 }, 2: center, 3: center, 4: center, 5: center, 6: center, 7: center, 8: center, 9: right, 10: center },
    margin,
    didDrawPage: (d) => {
      if (d.pageNumber > 1) pdfPageHeader(doc, title, o.ctx);
    },
  });
  const note = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(8.5);
  doc.setTextColor(...BRAND.muted);
  doc.text("Meal allowance days = night days + weekend days worked. Meal allowances (TZS) = days x the amount per day.", PDF_M, note);

  // Each employee on a new page.
  for (const e of employees) {
    if (!e.days.length && !e.leave.length) continue;
    doc.addPage();
    const head = `Timesheet · ${e.name}`;
    pdfPageHeader(doc, head, o.ctx);
    const sy = pdfSection(doc, PDF_CONT_TOP, e.name, [o.period, e.employmentNumber ? `Employee no ${e.employmentNumber}` : "", e.position].filter(Boolean).join("   ·   "));
    const lines = dayLines(e, o.shifts);
    const hrs = (pick: (h: ReturnType<typeof hoursOf>) => number) => n2(e.days.reduce((a, d) => a + pick(hoursOf(d)), 0));
    // Key figures first, for quick decisions.
    const hv = (pick: (h: ReturnType<typeof hoursOf>) => number) => `${hrs(pick) || "0.00"} h`;
    const cy = pdfCards(doc, sy, [
      { label: "Total working hours", value: hv((h) => h.total) },
      { label: "Normal overtime hours", value: hv((h) => h.ot) },
      { label: "Special overtime hours", value: hv((h) => h.special) },
    ]);
    autoTable(doc, {
      startY: cy + 4,
      head: [DAY_COLS.map((c) => sentenceCase(c.header))],
      body: lines.map((l) => [fmtDate(l.date), ...l.cells.map((c) => (typeof c === "number" ? n2(c) : c))]),
      foot: [["", "", "", "", "", "", "", "Total (Hrs)", hrs((h) => h.total), hrs((h) => h.ot), hrs((h) => h.special)].map((content, i) => ({ content, styles: i >= 7 ? (i === 7 ? right : center) : {} }))],
      showFoot: "lastPage",
      ...tableStyles,
      columnStyles: { 1: center, 3: center, 4: center, 5: center, 6: center, 7: center, 8: center, 9: center, 10: center },
      margin,
      didDrawPage: (d) => {
        if (d.pageNumber > 1) pdfPageHeader(doc, head, o.ctx);
      },
    });
  }
  pdfFooters(doc, printedAt, o.ctx);
  doc.save(`${safeName(o.filename)}.pdf`);
}
