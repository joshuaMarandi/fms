"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ColumnDef } from "@tanstack/react-table";
import { Download, Play, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { DatePicker } from "@/components/patterns/date-picker";
import { SearchSelect } from "@/components/patterns/search-select";
import { DataTable } from "@/components/patterns/data-table";
import { MonthlyBarChart, MonthlyLineChart, Widget } from "@/app/(app)/dashboard/charts";
import { createClient } from "@/lib/supabase/client";
import { useSession } from "@/components/permissions/provider";
import { exportCsv, exportExcel, exportPdf, type SummaryOptions } from "@/lib/export";
import { exportFleetCostPdf } from "@/lib/fleet-cost-pdf";
import { exportFleetCostWorkbook, type FleetCostInput } from "@/lib/fleet-cost-workbook";
import { SHEET_COLUMNS, buildFleetCostSheets, monthsBetween, type SheetIncident, type SheetVehicle } from "@/lib/fleet-cost-sheet";
import { FleetCostMonth } from "./fleet-cost-sheet";
import { exportTimesheetWorkbook, periodLabel } from "@/lib/timesheet-workbook";
import { exportTimesheetPdf, loadShiftsClient, loadTimesheetEmployees } from "@/lib/timesheet-export";
import { formatDate, formatNumber, humanize, todayISO } from "@/lib/utils";
import { hasKey, t } from "@/i18n";

export type Preset = { id: string; name: string; report_type: string; filters: Record<string, string> };
type Row = Record<string, unknown>;

const DATE_KEYS = new Set(["date", "month", "from", "to", "due_date", "date_completed", "refresher_date", "occurred_at", "closed_at"]);
/** Kilometre columns: not added up in the chart. */
const KM_KEYS = new Set(["km_start", "km_end", "odometer_km"]);
/** Column heading: the report's own label, else the column's, else the key in words. */
const header = (k: string, type = "") => (hasKey(`expenses.reports.${type}.col.${k}`) ? t(`expenses.reports.${type}.col.${k}`) : hasKey(`expenses.reports.col.${k}`) ? t(`expenses.reports.col.${k}`) : humanize(k));
/** Exports: columns under a band (Preventive, Corrective) carry a short heading, the band says the rest. */
const GROUPS: Record<string, Record<string, string>> = {
  maintenance: { pm_labour_tzs: "pm", pm_parts_tzs: "pm", maintenance_tzs: "pm", cr_labour_tzs: "cr", cr_parts_tzs: "cr", repair_tzs: "cr" },
};
const groupOf = (k: string, type: string) => GROUPS[type]?.[k];
/** Exports: what each report's summary shows beyond the added-up columns. */
const SUMMARY: Record<string, SummaryOptions> = {
  safety: {
    by: null,
    cards: ["km_run", "incidents", "near_misses", "injuries", "fatalities"],
    rates: [
      { label: "Incidents per 100,000 km", num: "incidents", den: "km_run", times: 100000 },
      { label: "Injuries per 100,000 km", num: "injuries", den: "km_run", times: 100000 },
      { label: "Fatalities per 100,000 km", num: "fatalities", den: "km_run", times: 100000 },
    ],
  },
};
const SHORT: Record<string, string> = { pm_labour_tzs: "labour_tzs", cr_labour_tzs: "labour_tzs", pm_parts_tzs: "spare_parts_tzs", cr_parts_tzs: "spare_parts_tzs", maintenance_tzs: "total_tzs", repair_tzs: "total_tzs" };


export function ReportBuilder({ types, presets, vehicles, drivers, canExport, canIncidents, companyId }: { types: string[]; presets: Preset[]; vehicles: SheetVehicle[]; drivers: { id: string; full_name: string }[]; canExport: boolean; /** Fleet cost: crashes per 100,000 km under each month. */ canIncidents: boolean; companyId: string }) {
  const router = useRouter();
  const session = useSession();
  const [type, setType] = React.useState(types[0] ?? "fuel");
  const [from, setFrom] = React.useState(() => {
    const [y, m] = todayISO().split("-").map(Number) as [number, number];
    return new Date(Date.UTC(y, m - 6, 1)).toISOString().slice(0, 10);
  });
  const [to, setTo] = React.useState(() => todayISO());
  const [vehicle, setVehicle] = React.useState("all");
  const [driver, setDriver] = React.useState("all");
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Fleet cost: what the report was run for (its months and vehicles), and the incidents of those dates.
  const [ran, setRan] = React.useState<{ type: string; from: string; to: string; vehicle: string } | null>(null);
  const [incidents, setIncidents] = React.useState<SheetIncident[] | null>(null);
  const [presetName, setPresetName] = React.useState("");

  async function run() {
    setBusy(true);
    const supabase = createClient();
    const withCrashes = type === "fleet_cost" && vehicle === "all" && canIncidents;
    const [{ data, error }, crashes] = await Promise.all([
      supabase.rpc("generate_report", { p_type: type, p_filters: { from, to, vehicle_id: vehicle === "all" ? null : vehicle, driver_id: driver === "all" ? null : driver } }),
      withCrashes ? supabase.rpc("generate_report", { p_type: "incidents", p_filters: { from, to } }) : Promise.resolve(null),
    ]);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setRows((data ?? []) as Row[]);
    setIncidents(withCrashes && crashes && !crashes.error ? ((crashes.data ?? []) as SheetIncident[]) : null);
    setRan({ type, from, to, vehicle });
  }

  async function savePreset() {
    if (!presetName.trim()) return;
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error } = await supabase.from("report_presets").insert({ company_id: companyId, user_id: user!.id, name: presetName.trim(), report_type: type, filters: { from, to, vehicle_id: vehicle, driver_id: driver } });
    if (error) toast.error(error.message);
    else {
      toast.success(t("common.saved"));
      setPresetName("");
      router.refresh();
    }
  }

  function applyPreset(p: Preset) {
    setType(p.report_type);
    if (p.filters.from) setFrom(p.filters.from);
    if (p.filters.to) setTo(p.filters.to);
    setVehicle(p.filters.vehicle_id ?? "all");
    setDriver(p.filters.driver_id ?? "all");
    setRows(null);
  }

  const keys = React.useMemo(() => (rows && rows.length ? Object.keys(rows[0]!) : []), [rows]);
  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(
    () =>
      keys.map((k) => ({
        id: k,
        header: header(k, type),
        accessorFn: (r) => r[k],
        cell: ({ row }) => {
          const v = row.original[k];
          if (v === null || v === undefined) return "";
          if (k === "month" && typeof v === "string") return new Date(`${v.slice(0, 7)}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
          if (DATE_KEYS.has(k) && typeof v === "string") return formatDate(v, k === "occurred_at" || k === "closed_at");
          if (typeof v === "number") return <span className="tabular-nums">{formatNumber(v, k.includes("per_") ? 2 : 0)}</span>;
          if (Array.isArray(v)) return v.map((x) => humanize(String(x))).join(", ");
          return String(v);
        },
      })),
    [keys, type],
  );

  // Chart: first date-like key as x, numeric keys as series, grouped by month.
  const chart = React.useMemo(() => {
    if (!rows || rows.length === 0) return null;
    const dateKey = keys.find((k) => DATE_KEYS.has(k) && typeof rows[0]![k] === "string");
    // Costs (TZS) when the report has them, else its other numbers; never readings or rates.
    const allNum = keys.filter((k) => typeof rows.find((r) => r[k] !== null)?.[k] === "number" && !k.includes("per_") && !KM_KEYS.has(k) && k !== "age" && k !== "status");
    const numKeys = allNum.some((k) => k.endsWith("_tzs")) ? allNum.filter((k) => k.endsWith("_tzs") && k !== "total_tzs") : allNum;
    if (!dateKey || numKeys.length === 0) return null;
    const byMonth = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const m = String(r[dateKey]).slice(0, 7);
      const acc = byMonth.get(m) ?? {};
      for (const k of numKeys) acc[k] = (acc[k] ?? 0) + Number(r[k] ?? 0);
      byMonth.set(m, acc);
    }
    const data = Array.from(byMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, v]) => ({ label: new Date(m + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short", year: "2-digit" }), ...v }));
    return { data, series: numKeys.slice(0, 6).map((k) => ({ key: k, label: header(k, type) })), unit: numKeys.some((k) => k.includes("tzs")) ? ("tzs" as const) : ("number" as const) };
  }, [rows, keys, type]);

  const exportCols = keys.map((k) => {
    const g = groupOf(k, type);
    return g ? { key: k, header: t(`expenses.reports.col.${SHORT[k]}`), group: t(`expenses.reports.group.${g}`) } : { key: k, header: header(k, type) };
  });
  // Fleet cost: the workbook's monthly sheets (every vehicle, each month of the dates run).
  const sheets = React.useMemo(() => {
    if (!rows || !ran || ran.type !== "fleet_cost" || !ran.from || !ran.to || ran.from > ran.to) return null;
    const fleet = ran.vehicle === "all" ? vehicles : vehicles.filter((v) => v.id === ran.vehicle);
    return buildFleetCostSheets(rows, fleet, monthsBetween(ran.from, ran.to), incidents, { from: ran.from, to: ran.to });
  }, [rows, ran, vehicles, incidents]);
  const sheetCsv = React.useMemo(() => {
    if (!sheets) return null;
    const cols = [{ key: "month", header: "Month" }, ...SHEET_COLUMNS.map((c) => ({ key: c.key, header: c.head.filter(Boolean).join(" ") }))];
    const flat = sheets.flatMap((s) => [...s.lines, s.total].map((l) => ({ month: s.label, ...l })));
    return { cols, flat };
  }, [sheets]);
  const vehicleName = vehicles.find((v) => v.id === vehicle)?.registration;
  const driverName = drivers.find((d) => d.id === driver)?.full_name;
  const docCtx = {
    brand: session.brand,
    printedBy: session.fullName,
    subtitle: [`${formatDate(from)} to ${formatDate(to)}`, vehicleName, driverName].filter(Boolean).join("  |  "),
  };
  const name = `${type}-report-${from}-${to}`;
  // Fleet cost: the workbook-style Excel and PDF (monthly, mid year, annual overview, graphs).
  const fleetInput: FleetCostInput | null =
    sheets && ran && rows
      ? {
          rows,
          vehicles: ran.vehicle === "all" ? vehicles : vehicles.filter((v) => v.id === ran.vehicle),
          from: ran.from,
          to: ran.to,
          incidents,
          vehiclesLabel: ran.vehicle === "all" ? "All vehicles" : (vehicles.find((v) => v.id === ran.vehicle)?.registration ?? ""),
          filename: name,
          ctx: docCtx,
        }
      : null;

  // Timesheet: the same workbook (and PDF) as the Timesheet page: a summary of every employee, then
  // each employee's days, for the dates the report was run on.
  async function exportTimesheet(kind: "xlsx" | "pdf") {
    if (!ran) return;
    try {
      const [employees, shifts] = await Promise.all([loadTimesheetEmployees({ from: ran.from, to: ran.to, driverId: driver === "all" ? undefined : driver }), loadShiftsClient()]);
      if (!employees.length) {
        toast.warning(t("timesheet.export_empty", { month: periodLabel(ran.from, ran.to) }));
        return;
      }
      const o = { period: periodLabel(ran.from, ran.to), employees, shifts, ctx: { brand: session.brand, printedBy: session.fullName }, filename: name };
      await (kind === "xlsx" ? exportTimesheetWorkbook(o) : exportTimesheetPdf(o));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("common.error"));
    }
  }
  const isTimesheet = ran?.type === "timesheet";

  return (
    <div className="space-y-6">
      <div className="page-card grid gap-4 p-4 md:grid-cols-5">
        <Field>
          <FieldLabel htmlFor="rep-type">{t("expenses.reports.type")}</FieldLabel>
          <Select value={type} onValueChange={(v) => { setType(v ?? "fuel"); setRows(null); }}>
            <SelectTrigger id="rep-type" className="h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {types.map((ty) => (
                <SelectItem key={ty} value={ty}>
                  {t(`expenses.reports.type.${ty}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="rep-from">{t("common.from")}</FieldLabel>
          <DatePicker id="rep-from" value={from} onChange={(v) => setFrom(v ?? "")} />
        </Field>
        <Field>
          <FieldLabel htmlFor="rep-to">{t("common.to")}</FieldLabel>
          <DatePicker id="rep-to" value={to} onChange={(v) => setTo(v ?? "")} />
        </Field>
        <Field>
          <FieldLabel htmlFor="rep-vehicle">{t("common.vehicle_filter")}</FieldLabel>
          <SearchSelect id="rep-vehicle" value={vehicle === "all" ? "" : vehicle} onChange={(v) => setVehicle(v || "all")} options={vehicles.map((v) => ({ value: v.id, label: v.registration }))} placeholder={t("common.all_vehicles")} />
        </Field>
        <Field>
          <FieldLabel htmlFor="rep-driver">{t("inspections.driver_name")}</FieldLabel>
          <SearchSelect id="rep-driver" value={driver === "all" ? "" : driver} onChange={(v) => setDriver(v || "all")} options={drivers.map((d) => ({ value: d.id, label: d.full_name }))} placeholder={t("common.all")} />
        </Field>
        <div className="flex flex-wrap items-end gap-2 md:col-span-5">
          <Button onClick={run} disabled={busy} className="h-10">
            <Play /> {t("expenses.reports.run")}
          </Button>
          {canExport && rows && rows.length ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-10">
                  <Download /> {t("common.export")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => (sheetCsv ? exportCsv(sheetCsv.cols, sheetCsv.flat, name) : exportCsv(exportCols, rows, name))}>{t("common.export_csv")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => (isTimesheet ? void exportTimesheet("xlsx") : fleetInput ? exportFleetCostWorkbook(fleetInput) : exportExcel(exportCols, rows, name, t(`expenses.reports.type.${type}`), docCtx, { summary: SUMMARY[type] }))}>{t("common.export_excel")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => (isTimesheet ? void exportTimesheet("pdf") : fleetInput ? exportFleetCostPdf(fleetInput) : exportPdf(exportCols, rows, name, t(`expenses.reports.type.${type}`), docCtx, { summary: SUMMARY[type] }))}>{t("common.export_pdf")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder={t("expenses.reports.preset_name")} aria-label={t("expenses.reports.preset_name")} className="h-10 w-48" />
            <Button variant="outline" className="h-10" onClick={savePreset} disabled={!presetName.trim()}>
              <Save /> {t("expenses.reports.save_preset")}
            </Button>
          </div>
        </div>
        {presets.length ? (
          <div className="flex flex-wrap items-center gap-2 md:col-span-5">
            <span className="text-xs text-muted-foreground">{t("expenses.reports.presets")}:</span>
            {presets.map((p) => (
              <Button key={p.id} size="sm" variant="secondary" onClick={() => applyPreset(p)}>
                {p.name}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {rows ? (
        rows.length === 0 ? (
          <p className="page-card p-6 text-center text-sm text-muted-foreground">{t("expenses.reports.no_rows")}</p>
        ) : (
          <Tabs defaultValue="table">
            <TabsList>
              <TabsTrigger value="table">{t("expenses.reports.table")} ({t("expenses.reports.rows", { count: rows.length })})</TabsTrigger>
              <TabsTrigger value="chart">{t("expenses.reports.chart")}</TabsTrigger>
            </TabsList>
            <TabsContent value="table" className="mt-4 space-y-6">
              {sheets ? sheets.map((s) => <FleetCostMonth key={s.month} sheet={s} />) : <DataTable<Row> columns={columns} data={rows} exportName={name} canExport={false} pageSize={50} dense />}
            </TabsContent>
            <TabsContent value="chart" className="mt-4">
              {chart ? (
                <Widget title={t(`expenses.reports.type.${type}`)} description={`${formatDate(from)} to ${formatDate(to)}`}>
                  {chart.series.length === 1 ? <MonthlyBarChart data={chart.data} series={chart.series} unit={chart.unit} /> : <MonthlyLineChart data={chart.data} series={chart.series} unit={chart.unit} />}
                </Widget>
              ) : (
                <p className="page-card p-6 text-center text-sm text-muted-foreground">{t("dashboard.no_data")}</p>
              )}
            </TabsContent>
          </Tabs>
        )
      ) : null}
    </div>
  );
}
