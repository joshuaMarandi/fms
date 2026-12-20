"use client";

import * as React from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useCan, useSession } from "@/components/permissions/provider";
import { exportTimesheetWorkbook, monthLabel } from "@/lib/timesheet-workbook";
import { exportTimesheetPdf, loadTimesheetEmployees, type ExportPerson } from "@/lib/timesheet-export";
import type { CompanyShift } from "@/lib/shifts";
import { todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/**
 * Export the timesheet of a month to Excel: a summary tab, then a tab per employee with their days.
 * On one employee's month it exports that employee only.
 */
export function TimesheetExportButton({ month: initial, people = [], employeeId, shifts }: { month?: string; people?: ExportPerson[]; employeeId?: string; shifts: CompanyShift[] }) {
  const can = useCan();
  const session = useSession();
  const [open, setOpen] = React.useState(false);
  const [month, setMonth] = React.useState(initial ?? todayISO().slice(0, 7));
  const [busy, setBusy] = React.useState<"xlsx" | "pdf" | null>(null);
  if (!can("expenses.timesheet", "export")) return null;

  async function run(kind: "xlsx" | "pdf") {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    setBusy(kind);
    try {
      const [y, m] = month.split("-").map(Number) as [number, number];
      const from = `${month}-01`;
      const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
      const employees = await loadTimesheetEmployees({ from, to, people, employeeId });
      if (!employees.length) {
        toast.warning(t("timesheet.export_empty", { month: monthLabel(month) }));
        return;
      }
      const one = employeeId ? employees[0]!.name : null;
      await (kind === "xlsx" ? exportTimesheetWorkbook : exportTimesheetPdf)({
        period: monthLabel(month),
        employees,
        shifts,
        ctx: { brand: session.brand, printedBy: session.fullName },
        filename: one ? `timesheet-${one}-${month}` : `timesheet-${month}`,
      });
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    } finally {
      setBusy(null);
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
          <Button type="button" variant="outline" onClick={() => void run("pdf")} disabled={!!busy || !/^\d{4}-\d{2}$/.test(month)}>
            {busy === "pdf" ? <Loader2 className="animate-spin" /> : <FileText />} {t("common.export_pdf")}
          </Button>
          <Button type="button" onClick={() => void run("xlsx")} disabled={!!busy || !/^\d{4}-\d{2}$/.test(month)}>
            {busy === "xlsx" ? <Loader2 className="animate-spin" /> : <FileSpreadsheet />} {t("common.export_excel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
