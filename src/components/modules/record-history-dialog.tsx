"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { History, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusChip } from "@/components/patterns/status-chip";
import { ExportMenu } from "@/components/patterns/export-menu";
import { DateRangeFilter, dateValueLabel, dateValueRange, type DateValue } from "@/components/patterns/date-range-filter";
import { isPeriod, monthRange } from "@/components/hub/periods";
import { cn, formatDate, formatNumber, formatTzs, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

export type HistoryColumn = {
  key: string;
  label: string;
  kind?: "date" | "datetime" | "text" | "tzs" | "km" | "number" | "status";
};

export type HistoryRow = Record<string, unknown> & { id: string; href: string };

/** The dates the list was showing (from the address), else the current month. */
function startValue(sp: URLSearchParams | null): DateValue {
  const period = sp?.get("period") ?? "";
  if (period === "all") return { kind: "all" };
  if (isPeriod(period)) return { kind: "period", period };
  const from = sp?.get("from") ?? "";
  const to = sp?.get("to") ?? "";
  if (from || to) return { kind: "range", from, to };
  const m = monthRange(todayISO().slice(0, 7));
  return { kind: "range", from: m.from, to: m.to };
}

/**
 * A button opening the history of one vehicle (or person) in a wide dialog: the records in the dates
 * chosen on the list (changeable here), with a search, a status filter, totals and a table. Each row
 * opens the record.
 */
export function RecordHistoryDialog({
  label,
  title,
  description,
  rows,
  columns,
  dateKey,
  sumKey,
  sumLabel,
  countedStatuses,
  currentId,
  searchKeys,
  inline = false,
  statusTiles = false,
  exportName,
}: {
  label: string;
  title: string;
  description?: string;
  rows: HistoryRow[];
  columns: HistoryColumn[];
  /** The date each record is filtered on (YYYY-MM-DD). */
  dateKey: string;
  /** Money added up in the totals. */
  sumKey?: string;
  sumLabel?: string;
  /** Only these statuses count in the money total (for example approved and completed). */
  countedStatuses?: string[];
  currentId?: string;
  searchKeys: string[];
  /** Shown in the page (a card) instead of behind a button. */
  inline?: boolean;
  /** Counts by status (waiting, approved, rejected) in the cards. */
  statusTiles?: boolean;
  /** Offers Export (Excel, PDF, CSV) of the records shown, in the dates chosen. */
  exportName?: string;
}) {
  const sp = useSearchParams();
  const [open, setOpen] = React.useState(false);
  const [dates, setDates] = React.useState<DateValue>(() => startValue(sp));
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const hasStatus = columns.some((c) => c.kind === "status");
  const statuses = React.useMemo(() => (hasStatus ? [...new Set(rows.map((r) => String(r.status ?? "")).filter(Boolean))] : []), [rows, hasStatus]);

  const shown = React.useMemo(() => {
    const range = dates.kind === "pick" ? monthRange(dates.value.replace(/^m:/, "")) : dateValueRange(dates);
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      const d = String(r[dateKey] ?? "").slice(0, 10);
      if (range && (!d || d < range.from || d > range.to)) return false;
      if (status !== "all" && String(r.status ?? "") !== status) return false;
      if (needle && !searchKeys.some((k) => String(r[k] ?? "").toLowerCase().includes(needle))) return false;
      return true;
    });
  }, [rows, dates, q, status, dateKey, searchKeys]);

  const counted = countedStatuses ? shown.filter((r) => countedStatuses.includes(String(r.status ?? ""))) : shown;
  const total = sumKey ? counted.reduce((s, r) => s + (Number(r[sumKey]) || 0), 0) : 0;

  const cell = (c: HistoryColumn, r: HistoryRow) => {
    const v = r[c.key];
    if (v == null || v === "") return "";
    switch (c.kind) {
      case "date":
        return formatDate(String(v));
      case "datetime":
        return formatDate(String(v), true);
      case "tzs":
        return formatTzs(Number(v));
      case "km":
        return `${formatNumber(Number(v), 0)} km`;
      case "number":
        return formatNumber(Number(v), 2);
      case "status":
        return <StatusChip status={String(v)} />;
      default:
        return Array.isArray(v) ? v.join(", ") : String(v);
    }
  };
  // Money to the right, short numbers centred, text to the left.
  const right = (c: HistoryColumn) => c.kind === "tzs";
  const center = (c: HistoryColumn) => c.kind === "km" || c.kind === "number";

  // Export: what is shown, as text (dates, status names) and numbers (money).
  const exportCols = columns.map((c) => ({ key: c.key, header: c.label }));
  const exportRows = shown.map((r) =>
    Object.fromEntries(
      columns.map((c) => {
        const v = r[c.key];
        if (v == null || v === "") return [c.key, ""];
        if (c.kind === "tzs" || c.kind === "km" || c.kind === "number") return [c.key, Number(v)];
        if (c.kind === "date") return [c.key, formatDate(String(v))];
        if (c.kind === "datetime") return [c.key, formatDate(String(v), true)];
        if (c.kind === "status") return [c.key, t(`status.${String(v)}`)];
        return [c.key, Array.isArray(v) ? v.join(", ") : String(v)];
      }),
    ),
  );

  const filterBar = (
    <>
      {/* Filters: dates (starting from the list's), search and status. */}
          <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-4 py-3 md:px-6">
            <DateRangeFilter value={dates} onChange={setDates} first="month" />
            <div className="relative min-w-48 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("common.search")} className="h-10 pl-9" aria-label={t("common.search")} />
            </div>
            {hasStatus && statuses.length > 1 ? (
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-10 w-44" aria-label={t("common.status")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("history.all_statuses")}</SelectItem>
                  {statuses.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`status.${s}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            {exportName ? <ExportMenu columns={exportCols} rows={exportRows} filename={exportName} title={title} subtitle={dateValueLabel(dates)} /> : null}
          </div>
    </>
  );
  const content = (
    <>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border bg-card px-4 py-3">
                <dt className="text-xs text-muted-foreground">{t("history.period")}</dt>
                <dd className="mt-1 font-semibold">{dateValueLabel(dates)}</dd>
              </div>
              <div className="rounded-lg border bg-card px-4 py-3">
                <dt className="text-xs text-muted-foreground">{t("history.records")}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums">{shown.length}</dd>
              </div>
              {statusTiles ? (
                <div className="rounded-lg border bg-card px-4 py-3">
                  <dt className="text-xs text-muted-foreground">{t("history.by_status")}</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                    <span>
                      {t("trips.summary.waiting")}: <b className="tabular-nums">{shown.filter((r) => r.status === "submitted").length}</b>
                    </span>
                    <span>
                      {t("trips.summary.approved")}: <b className="tabular-nums">{shown.filter((r) => r.status === "approved" || r.status === "completed").length}</b>
                    </span>
                    <span>
                      {t("trips.summary.rejected")}: <b className="tabular-nums">{shown.filter((r) => r.status === "rejected").length}</b>
                    </span>
                  </dd>
                </div>
              ) : null}
              {sumKey ? (
                <div className="rounded-lg border bg-card px-4 py-3">
                  <dt className="text-xs text-muted-foreground">{sumLabel ?? t("history.total")}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums">{formatTzs(total)}</dd>
                </div>
              ) : null}
            </dl>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-160 text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    {columns.map((c) => (
                      <th key={c.key} className={cn("px-3 py-2 font-medium whitespace-nowrap", right(c) && "text-right", center(c) && "text-center")}>
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length} className="px-3 py-8 text-center text-muted-foreground">
                        {t("history.none")}
                      </td>
                    </tr>
                  ) : (
                    shown.map((r) => (
                      <tr key={r.id} className={cn("border-t", r.id === currentId && "bg-primary/5")}>
                        {columns.map((c, i) => (
                          <td key={c.key} className={cn("px-3 py-2", right(c) && "text-right tabular-nums", center(c) && "text-center tabular-nums", c.kind === "tzs" && "font-medium")}>
                            {i === 0 ? (
                              <Link href={r.href} scroll={false} className="font-medium text-primary underline-offset-4 hover:underline">
                                {cell(c, r) || t("common.view")}
                              </Link>
                            ) : (
                              cell(c, r)
                            )}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
                {sumKey && shown.length ? (
                  <tfoot>
                    <tr className="border-t bg-muted/40 font-semibold">
                      {columns.map((c, i) => (
                        <td key={c.key} className={cn("px-3 py-2", c.key === sumKey && "text-right tabular-nums")}>
                          {c.key === sumKey ? formatTzs(total) : i === 0 ? (sumLabel ?? t("history.total")) : ""}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
    </>
  );

  if (inline) {
    return (
      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle className="text-base">{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        {filterBar}
        <CardContent className="space-y-4 pt-4">{content}</CardContent>
      </Card>
    );
  }

  return (
    <>
      <Button type="button" variant="view" className="h-10" onClick={() => setOpen(true)}>
        <History /> {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[94svh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(96vw,80rem)]">
          <DialogHeader className="border-b p-4 pr-12 md:px-6">
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          {filterBar}
          <div
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 md:p-6"
            onClickCapture={(e) => {
              if ((e.target as HTMLElement).closest("a[href]")) setOpen(false);
            }}
          >
            {content}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
