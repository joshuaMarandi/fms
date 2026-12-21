"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { DataTable } from "@/components/patterns/data-table";
import { ReminderChip, StatusChip } from "@/components/patterns/status-chip";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { DocButton, type DocRef } from "@/components/patterns/doc-button";
import { usePermissions } from "@/components/permissions/provider";
import { deleteRecord } from "@/lib/data/records";
import { getModule, moduleFileField } from "@/modules/registry";
import type { ColumnSpec, ListDef } from "@/modules/types";
import { draftEditable } from "@/lib/forms/schema";
import { ActionRequiredCell, ActionTakenCell, ItemsCell, actionsText } from "@/components/inspections/anomaly-cells";
import { CloseAnomalyDialog, type OpenAnomaly } from "@/components/inspections/close-anomaly-dialog";
import { formatDate, formatNumber, formatTzs } from "@/lib/utils";
import { hasKey, t } from "@/i18n";

type Row = Record<string, unknown> & { id: string };

export function getPath(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

const tl = (k: string) => (hasKey(k) ? t(k) : k);

/** One column of a list shown as lines: the items one under another, each on a line of the same height. */
function LinesCell({ spec, value }: { spec: ColumnSpec; value: unknown }) {
  const items = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  if (!spec.line || items.length === 0) return <span className="text-muted-foreground">{"—"}</span>;
  const line = spec.line;
  const lineSpec: ColumnSpec = { key: line.key, header: spec.header, type: line.type, options: line.options, digits: line.digits };
  return (
    <span className="flex flex-col">
      {items.map((x, i) => {
        const v = getPath(x, line.key);
        const empty = v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
        return (
          <span key={String(x.id ?? i)} className="flex min-h-9 items-center border-t border-dashed py-1 whitespace-nowrap first:border-t-0">
            {empty && line.empty ? <span className="text-muted-foreground">{tl(line.empty)}</span> : renderCell(lineSpec, v)}
          </span>
        );
      })}
    </span>
  );
}

export function renderCell(spec: ColumnSpec, value: unknown): React.ReactNode {
  if (spec.type === "lines") return <LinesCell spec={spec} value={value} />;
  // Sent (green, with when) or Not sent (red): solid colours.
  if (spec.type === "sent")
    return value ? (
      <span className="inline-flex h-6 items-center rounded-full bg-success px-2.5 text-xs font-semibold text-on-success" title={formatDate(value as string, true)}>
        {t("travel.status_sent")}
      </span>
    ) : (
      <span className="inline-flex h-6 items-center rounded-full bg-danger px-2.5 text-xs font-semibold text-on-danger">{t("travel.status_not_sent")}</span>
    );
  if (value === null || value === undefined || value === "") return <span className="text-muted-foreground">{"—"}</span>;
  switch (spec.type) {
    case "number":
      return <span className="tabular-nums">{formatNumber(value as number, spec.digits ?? 0)}</span>;
    case "km":
      return <span className="tabular-nums">{formatNumber(value as number, spec.digits ?? 0)} km</span>;
    case "litres":
      return <span className="tabular-nums">{formatNumber(value as number, spec.digits ?? 1)} L</span>;
    case "hours":
      return <span className="tabular-nums">{formatNumber(value as number, spec.digits ?? 2)} h</span>;
    case "tzs":
      return <span className="tabular-nums">{formatTzs(value as number)}</span>;
    case "date":
      return formatDate(value as string);
    case "datetime":
      return formatDate(value as string, true);
    case "time":
      return String(value).slice(0, 5);
    case "status":
      return <StatusChip status={String(value)} />;
    case "reminder":
      return value === "N/A" ? <span className="text-muted-foreground">{t("common.not_applicable")}</span> : <ReminderChip date={value as string} />;
    case "reminder_date":
      return value === "N/A" ? <span className="text-muted-foreground">{t("common.not_applicable")}</span> : <ReminderChip date={value as string} showDate />;
    case "items":
      return <ItemsCell value={value} nowrap={spec.nowrap} />;
    case "action_required":
      return <ActionRequiredCell value={value} />;
    case "action_taken":
      return <ActionTakenCell value={value} />;
    case "actions": {
      const list = (Array.isArray(value) ? (value as { action_required?: string; status?: string; deleted_at?: string | null }[]) : []).filter((a) => !a.deleted_at);
      if (list.length === 0) return <span className="text-muted-foreground">{"—"}</span>;
      const open = list.filter((a) => a.status === "open").length;
      return (
        <span className="flex max-w-90 items-center gap-2">
          <StatusChip status={open ? "open" : "closed"} tone={open ? "danger" : "success"} label={open ? t("inspections.actions_open", { count: open }) : t("inspections.actions_closed")} />
          <span className="truncate text-sm">{list.map((a) => a.action_required).filter(Boolean).join("; ")}</span>
        </span>
      );
    }
    case "discrepancy": {
      // Attained minus target km/L. Good when at or above target, or at most 2 km/L below it.
      const d = Number(value);
      const good = d >= -CONSUMPTION_TOLERANCE;
      return (
        <span className="flex items-center gap-2 tabular-nums">
          {(d > 0 ? "+" : "") + formatNumber(d, 2)}
          <StatusChip status={good ? "good" : "poor"} tone={good ? "success" : "danger"} label={good ? t("expenses.fuel.good") : t("expenses.fuel.poor")} />
        </span>
      );
    }
    case "docs":
      return <DocButton docs={Array.isArray(value) ? (value as DocRef[]) : []} compact />;
    case "multiline":
      return <span className="block min-w-50 max-w-105 whitespace-pre-line text-sm">{String(value)}</span>;
    case "bool":
      return value ? t("common.yes") : t("common.no");
    case "label": {
      const opt = spec.options?.find((o) => o.value === String(value));
      return opt ? tl(opt.label) : String(value);
    }
    case "tags": {
      const arr = Array.isArray(value) ? (value as string[]) : [String(value)];
      return (
        <span className="flex max-w-80 flex-wrap gap-1">
          {arr.map((v) => {
            const opt = spec.options?.find((o) => o.value === v);
            return (
              <span key={v} className="status-chip status-chip-neutral">
                {opt ? tl(opt.label) : v}
              </span>
            );
          })}
        </span>
      );
    }
    default:
      return <span className="block max-w-90 truncate">{String(value)}</span>;
  }
}

/** How far below the target km/L a vehicle may be and still count as Good. */
export const CONSUMPTION_TOLERANCE = 2;

export function exportValue(spec: ColumnSpec, value: unknown): unknown {
  if (spec.type === "sent") return value ? t("travel.status_sent") : t("travel.status_not_sent");
  if (value === null || value === undefined) return "";
  if (spec.type === "lines") {
    const line = spec.line;
    if (!line || !Array.isArray(value)) return "";
    const lineSpec: ColumnSpec = { key: line.key, header: spec.header, type: line.type, options: line.options, digits: line.digits };
    return (value as Record<string, unknown>[]).map((x) => {
      const v = exportValue(lineSpec, getPath(x, line.key));
      return v === "" && line.empty ? tl(line.empty) : String(v);
    }).join("; ");
  }
  if (spec.type === "discrepancy") {
    const d = Number(value);
    return `${d > 0 ? "+" : ""}${formatNumber(d, 2)} (${d >= -CONSUMPTION_TOLERANCE ? t("expenses.fuel.good") : t("expenses.fuel.poor")})`;
  }
  if (spec.type === "label") return spec.options?.find((o) => o.value === String(value))?.label ? tl(spec.options.find((o) => o.value === String(value))!.label) : value;
  if (spec.type === "tags" && Array.isArray(value)) return value.map((v) => (spec.options?.find((o) => o.value === v) ? tl(spec.options.find((o) => o.value === v)!.label) : v)).join(", ");
  if (spec.type === "status") return hasKey(`status.${value}`) ? t(`status.${value}`) : value;
  if (spec.type === "date" || spec.type === "reminder_date") return formatDate(value as string);
  if (spec.type === "actions" && Array.isArray(value))
    return (value as { action_required?: string; status?: string; deleted_at?: string | null }[])
      .filter((a) => !a.deleted_at)
      .map((a) => `${a.action_required ?? ""} (${hasKey(`status.${a.status}`) ? t(`status.${a.status}`) : a.status})`)
      .join("; ");
  if (spec.type === "action_required") return actionsText(value, "required");
  if (spec.type === "action_taken") return actionsText(value, "taken");
  if (spec.type === "datetime") return formatDate(value as string, true);
  if (spec.type === "docs") return Array.isArray(value) ? (value as DocRef[]).map((d) => d.file_name).join(", ") : "";
  return value;
}

/** The export rows of a record with lines: one per line; what is added up is on the first one only. */
function expandLines(list: ListDef, row: Row, exported: Record<string, unknown>): Record<string, unknown>[] {
  const items = getPath(row, list.exportLines!);
  if (!Array.isArray(items) || items.length === 0) return [exported];
  const lineCols = list.columns.filter((c) => c.type === "lines" && c.key === list.exportLines && (c.id ?? c.key) in exported);
  if (lineCols.length === 0) return [exported];
  return (items as Record<string, unknown>[]).map((item, i) => {
    const out = { ...exported };
    if (i > 0) for (const k of list.totals ?? []) if (k in out) out[k] = "";
    for (const c of lineCols) {
      const id = c.id ?? c.key;
      if (id in out) out[id] = exportValue({ key: c.line!.key, header: c.header, type: c.line!.type, options: c.line!.options }, getPath(item, c.line!.key));
    }
    return out;
  });
}

/** Columns not offered in Filters (dates have the date filter; amounts and documents are not choices). */
const ALIGN: Record<string, "center" | "right" | undefined> = { number: "center", km: "center", litres: "center", hours: "center", tzs: "right", bool: "center" };
const NO_FILTER = new Set(["number", "tzs", "km", "hours", "date", "datetime", "time", "reminder", "reminder_date", "docs", "actions", "action_required", "action_taken", "lines", "discrepancy"]);

export function ModuleTable({ moduleKey, rows, pathPrefix, hiddenColumns, variant = "list", dateFilter = true }: { moduleKey: string; rows: Row[]; pathPrefix?: string; hiddenColumns?: string[]; variant?: "list" | "details"; dateFilter?: boolean }) {
  const def = getModule(moduleKey);
  const router = useRouter();
  const { can, session } = usePermissions();
  const [pendingDelete, setPendingDelete] = React.useState<Row | null>(null);
  // Open anomaly being closed from the Action required column (approve on Inspections).
  const [closingAnomaly, setClosingAnomaly] = React.useState<OpenAnomaly | null>(null);
  const canCloseAnomaly = can("inspections", "approve");
  const base = pathPrefix ?? def.recordPath ?? def.path;
  // A record opened from the list keeps the list's dates, so its history pop-up starts on them.
  const sp = useSearchParams();
  const dates = new URLSearchParams();
  for (const k of ["period", "from", "to"]) {
    const v = sp?.get(k);
    if (v) dates.set(k, v);
  }
  const dq = dates.toString();
  const hiddenKey = (hiddenColumns ?? []).join(",");
  const fileField = moduleFileField(def);
  const mayAttach = can(def.resource, "edit") || can(def.resource, "create");

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(
    () =>
      (variant === "details" && def.list.detailColumns ? def.list.detailColumns : def.list.columns).filter((spec) => !hiddenKey.split(",").includes(spec.id ?? spec.key)).map((spec) => ({
        id: spec.id ?? spec.key,
        header: tl(spec.headerBy ? spec.headerBy(rows) : spec.header),
        accessorFn: (row) => exportValue(spec, getPath(row, spec.key)),
        cell: ({ row }) =>
          spec.type === "docs" && fileField && mayAttach ? (
            <DocButton
              docs={(getPath(row.original, spec.key) as DocRef[] | undefined) ?? []}
              compact
              upload={{ table: def.table, rowId: row.original.id, resource: def.resource, bucket: fileField.bucket ?? "forms", label: tl(fileField.label), labels: (fileField.labels ?? [fileField.label]).map((l) => tl(l)), sensitive: fileField.sensitive }}
            />
          ) : spec.type === "action_required" ? (
            <ActionRequiredCell value={getPath(row.original, spec.key)} onClose={canCloseAnomaly ? setClosingAnomaly : undefined} />
          ) : spec.type === "status" && def.statusLabels?.[String(getPath(row.original, spec.key))] ? (
            <StatusChip status={String(getPath(row.original, spec.key))} label={tl(def.statusLabels[String(getPath(row.original, spec.key))])} />
          ) : (
            renderCell(spec, getPath(row.original, spec.key))
          ),
        enableSorting: spec.sortable !== false,
        // The status filter chips hold the stored value (for example "anomalies"), not the label.
        ...(spec.key === def.list.statusColumn ? { filterFn: (row: { original: Row }, _id: string, value: unknown) => value === undefined || String(getPath(row.original, spec.key) ?? "") === value } : {}),
        enableHiding: true,
        // Date columns feed the table's From and To filter.
        // Short numbers centred, money to the right, text to the left.
        meta: { hidden: spec.hidden, align: ALIGN[spec.type ?? "text"], ...(NO_FILTER.has(spec.type ?? "text") ? { filter: false } : {}), ...(spec.type === "date" || spec.type === "datetime" || spec.type === "reminder_date" ? { dateOf: (row: Row) => getPath(row, spec.key) } : {}) },
      })),
    [def, hiddenKey, variant, fileField, mayAttach, rows, canCloseAnomaly, setClosingAnomaly],
  );

  const canEdit = can(def.resource, "edit");
  const canDelete = can(def.resource, "delete");

  return (
    <>
      <DataTable<Row>
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        searchKeys={def.list.searchKeys?.map((k) => k as keyof Row & string)}
        statusColumn={def.list.statusColumn}
        statusLabel={(s) => {
          const spec = def.list.columns.find((c) => c.key === def.list.statusColumn);
          const opt = spec?.type === "label" ? spec.options?.find((o) => o.value === s) : undefined;
          if (opt) return tl(opt.label);
          return def.statusLabels?.[s] ? tl(def.statusLabels[s]) : undefined;
        }}
        totals={def.list.totals ? Object.fromEntries(def.list.totals.map((k) => [k, formatTzs])) : undefined}
        exportExpand={def.list.exportLines ? (row, exported) => expandLines(def.list, row, exported) : undefined}
        rowHref={(r) => `${base}/${r.id}${dq ? `?${dq}` : ""}`}
        dateFilter={dateFilter}
        canExport={can(def.resource, "export")}
        exportName={def.exportName}
        exportTitle={tl(def.title)}
        rowActions={[
          { label: t("common.view"), href: (r) => `${base}/${r.id}${dq ? `?${dq}` : ""}` },
          // Opens the record straight in its form. A draft may also be changed by whoever the module allows.
          { label: t("common.edit"), href: (r) => `${base}/${r.id}?edit=1`, hidden: (r) => !!def.lockedWhen?.(r) || !(canEdit || (draftEditable(def.schema.creatorEditsDraft, r, session.userId) && can(def.resource, "create"))) },
          { label: t("common.delete"), destructive: true, onSelect: (r) => setPendingDelete(r), hidden: (r) => !canDelete || !!def.lockedWhen?.(r) },
        ]}
      />
      <CloseAnomalyDialog anomaly={closingAnomaly} onOpenChange={(o) => !o && setClosingAnomaly(null)} onClosed={() => router.refresh()} revalidate={[base]} />
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        description={t("common.confirm_delete")}
        destructive
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const res = await deleteRecord(def.table, pendingDelete.id, [base]);
          if (!res.ok) toast.error(res.error);
          else {
            toast.success(t("common.deleted"));
            router.refresh();
          }
          setPendingDelete(null);
        }}
      />
    </>
  );
}
