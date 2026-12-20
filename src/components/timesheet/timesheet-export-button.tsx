"use client";

import * as React from "react";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useCan, useSession } from "@/components/permissions/provider";
import { createClient } from "@/lib/supabase/client";
import { exportTimesheetWorkbook, monthLabel, type TsDay, type TsEmployee } from "@/lib/timesheet-workbook";
import type { CompanyShift } from "@/lib/shifts";
import { todayISO } from "@/lib/utils";
import { t } from "@/i18n";

export type ExportPerson = { id: string; name: string; position: string; employmentNumber: string };

type DayRow = TsDay & { timesheet: { employee_id: string | null; employee_name: string; employment_number: string | null; job_title: string | null } };
type LeaveRow = { employee_id: string | null; date_from: string; date_to: string; category: { name?: string } | null };

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Export the timesheet of a month to Excel: a summary tab, then a tab per employee with their days.
 * On one employee's month it exports that employee only.
 */
export function TimesheetExportButton({ month: initial, people = [], employeeId, shifts }: { month?: string; people?: ExportPerson[]; employeeId?: string; shifts: CompanyShift[] }) {
  const can = useCan();
  const session = useSession();
  const [open, setOpen] = React.useState(false);
  const [month, setMonth] = React.useState(initial ?? todayISO().slice(0, 7));
  const [busy, setBusy] = React.useState(false);
  if (!can("expenses.timesheet", "export")) return null;

  async function run() {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    setBusy(true);
    try {
      const [y, m] = month.split("-").map(Number) as [number, number];
      const from = `${month}-01`;
      const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
      const supabase = createClient();
      let dq = supabase
        .from("timesheet_days")
        .select("work_date, day_type, shift, time_in, break_from, break_to, time_out, total_hours, overtime_hours, special_overtime_hours, timesheet:timesheets!inner(employee_id, employee_name, employment_number, job_title, deleted_at)")
        .is("timesheet.deleted_at", null)
        .is("deleted_at", null)
        .gte("work_date", from)
        .lte("work_date", to)
        .order("work_date");
      let lq = supabase.from("leave_requests").select("employee_id, date_from, date_to, category:leave_categories(name)").in("status", ["approved", "completed"]).is("deleted_at", null).lte("date_from", to).gte("date_to", from);
      if (employeeId) {
        dq = dq.eq("timesheet.employee_id", employeeId);
        lq = lq.eq("employee_id", employeeId);
      }
      const [{ data: days, error }, { data: leave }] = await Promise.all([dq, lq]);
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
      for (const p of people) if (!employeeId || p.id === employeeId) get(p.id, p.name, p.position, p.employmentNumber);
      for (const d of (days ?? []) as unknown as DayRow[]) {
        const s = d.timesheet;
        get(s.employee_id ?? `name:${s.employee_name}`, s.employee_name, s.job_title ?? "", s.employment_number ?? "").days.push(d);
      }
      // Approved leave on days not recorded on the timesheet.
      for (const l of (leave ?? []) as unknown as LeaveRow[]) {
        if (!l.employee_id) continue;
        const e = byKey.get(l.employee_id);
        if (!e) continue;
        const recorded = new Set(e.days.map((d) => d.work_date));
        for (let d = l.date_from < from ? from : l.date_from; d <= (l.date_to > to ? to : l.date_to); d = nextDay(d)) {
          if (!recorded.has(d) && !e.leave.some((x) => x.date === d)) e.leave.push({ date: d, category: l.category?.name ?? "" });
        }
      }
      const employees = [...byKey.values()];
      if (!employees.length) {
        toast.warning(t("timesheet.export_empty", { month: monthLabel(month) }));
        return;
      }
      const one = employeeId ? employees[0]!.name : null;
      await exportTimesheetWorkbook({
        month,
        employees,
        shifts,
        ctx: { brand: session.brand, printedBy: session.fullName },
        filename: one ? `timesheet-${one}-${month}` : `timesheet-${month}`,
      });
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="view" className="h-10">
          <FileSpreadsheet /> {t("timesheet.export_excel")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("timesheet.export_excel")}</DialogTitle>
          <DialogDescription>{employeeId ? t("timesheet.export_one_hint") : t("timesheet.export_hint")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="ts-export-month">{t("timesheet.export_month")}</Label>
          <Input id="ts-export-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-10" />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={() => void run()} disabled={busy || !/^\d{4}-\d{2}$/.test(month)}>
            {busy ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />} {t("common.export_excel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
