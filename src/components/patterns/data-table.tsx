"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ColumnDef,
  type ColumnFiltersState,
  type SortingState,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Filter, Inbox, MoreHorizontal, Search, Settings2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { FilterFn } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusChip } from "./status-chip";
import { ANY_DATE, DateRangeFilter, dateValueRange, type DateValue } from "./date-range-filter";
import { useUrlDateValue } from "./url-date-filter";
import { useHeaderDateOptions, useHeaderDates } from "@/components/shell/header-tools";
import { useSession } from "@/components/permissions/provider";
import { exportCsv, exportExcel, exportPdf, type ExportColumn, type ExportRow } from "@/lib/export";
import { startNavigationProgress } from "@/components/shell/navigation-progress";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

export type RowAction<T> = {
  label: string;
  onSelect?: (row: T) => void;
  href?: (row: T) => string;
  destructive?: boolean;
  hidden?: (row: T) => boolean;
};

/** Values of a cell as plain text for the column filters (lists become their items). */
function cellTexts(v: unknown): string[] {
  if (v === null || v === undefined || v === "") return [];
  if (Array.isArray(v)) return v.flatMap(cellTexts);
  if (typeof v === "object") return [];
  return [String(v).trim()].filter(Boolean);
}

/** A column filter: the cell (or one of its items) is the value chosen. */
const pickFilter: FilterFn<Record<string, unknown>> = (row, id, value) => {
  if (value === undefined || value === "") return true;
  return cellTexts(row.getValue(id)).includes(String(value));
};

const DATE_TEXT = /^(\d{4}-\d{2}-\d{2}|\d{1,2} [A-Z][a-z]{2} \d{4})/;
const NUMBER_TEXT = /^-?[\d,.\s]+(%| km| h| TZS| L)?$|^TZS\s?[\d,.]+$/;

export type DataTableProps<T> = {
  columns: ColumnDef<T, unknown>[];
  data: T[];
  /** Keys searched by the free-text box */
  searchKeys?: (keyof T & string)[];
  /** Column id holding a status for the filter chips */
  statusColumn?: string;
  statusOptions?: string[];
  /** Chip label for a status value (defaults to the status.* wording). */
  statusLabel?: (status: string) => string | undefined;
  /** The date filter (on by default when a column holds dates); off where the page filters dates itself. */
  dateFilter?: boolean;
  rowHref?: (row: T) => string | undefined;
  /** Called on row click when there is no rowHref (for actions such as opening a workspace). */
  onRowClick?: (row: T) => void;
  rowActions?: RowAction<T>[];
  canExport?: boolean;
  exportName?: string;
  exportTitle?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  pageSize?: number;
  toolbar?: React.ReactNode;
  getRowId?: (row: T) => string;
  dense?: boolean;
  /** Columns added up in a Total row (under the table and at the end of exports), with how to show each sum. */
  totals?: Record<string, (sum: number) => string>;
  /** The export rows of one record, given its row (for example one per item of a list it holds). */
  exportExpand?: (row: T, exported: ExportRow) => ExportRow[];
};

export function DataTable<T extends Record<string, unknown>>({
  columns,
  data,
  searchKeys,
  statusColumn,
  statusOptions,
  statusLabel,
  rowHref,
  onRowClick,
  rowActions,
  canExport,
  exportName = "export",
  exportTitle,
  emptyTitle,
  emptyDescription,
  pageSize = 20,
  toolbar,
  getRowId,
  dense,
  dateFilter = true,
  totals,
  exportExpand,
}: DataTableProps<T>) {
  // TanStack Table keeps its own state that React Compiler cannot memoise safely: leave this component as written.
  "use no memo";
  const router = useRouter();
  const session = useSession();
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [globalFilter, setGlobalFilter] = React.useState("");
  const [ownDate, setDateValue] = React.useState<DateValue>(ANY_DATE);

  // Date filter: the first column that says how to read its date (meta.dateOf), else the first
  // plain column whose values are dates. Every table with a date gets a From and To filter.
  const dateOf = React.useMemo<((row: T) => string | null) | null>(() => {
    for (const c of columns) {
      const fn = (c.meta as { dateOf?: (row: T) => unknown } | undefined)?.dateOf;
      if (fn) return (row: T) => {
        const v = fn(row);
        return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
      };
    }
    for (const c of columns) {
      const key = (c as { accessorKey?: string }).accessorKey;
      if (!key) continue;
      const sample = data.find((r) => r[key] !== null && r[key] !== undefined && r[key] !== "")?.[key];
      if (typeof sample === "string" && /^\d{4}-\d{2}-\d{2}/.test(sample)) {
        return (row: T) => {
          const v = row[key];
          return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
        };
      }
    }
    return null;
  }, [columns, data]);
  // Column alignment: meta.align when the column says; otherwise a column whose values are all
  // numbers is centred (counts, km, days). Text stays on the left.
  const alignOf = React.useMemo(() => {
    const map = new Map<string, "center" | "right" | undefined>();
    for (const c of columns) {
      const id = (c.id ?? (c as { accessorKey?: string }).accessorKey) as string | undefined;
      if (!id) continue;
      const given = (c.meta as { align?: "center" | "right" | "left" } | undefined)?.align;
      if (given) {
        map.set(id, given === "left" ? undefined : given);
        continue;
      }
      const key = (c as { accessorKey?: string }).accessorKey;
      const fn = (c as { accessorFn?: (r: T, i: number) => unknown }).accessorFn;
      if (!key && !fn) continue;
      let seen = 0;
      let numeric = true;
      for (let i = 0; i < data.length && i < 200; i++) {
        const v = key ? data[i]![key] : fn!(data[i]!, i);
        if (v === null || v === undefined || v === "") continue;
        seen++;
        if (typeof v !== "number") {
          numeric = false;
          break;
        }
      }
      // Money columns (amounts in TZS) line up on the right; other numbers are centred.
      if (seen > 0 && numeric) map.set(id, /tzs|cost|amount|price|money|spent|paid/i.test(id) ? "right" : "center");
    }
    return map;
  }, [columns, data]);
  const alignClass = (id: string) => (alignOf.get(id) === "center" ? "text-center" : alignOf.get(id) === "right" ? "text-right" : undefined);

  // The page's date picker is in the top bar; this table follows it.
  const inHeader = useHeaderDates(dateFilter && !!dateOf);
  const headerOptions = useHeaderDateOptions();
  const urlDate = useUrlDateValue(headerOptions.defaultPeriod, headerOptions.defaultMonth, headerOptions.defaultDay);
  const dateValue = inHeader ? urlDate : ownDate;
  // Filter on the dates themselves (text), never on the object: a new array on every render makes the
  // table reset its page and render again, without end.
  const range = dateFilter && dateOf ? dateValueRange(dateValue) : null;
  const rangeFrom = range?.from ?? null;
  const rangeTo = range?.to ?? null;
  const rowsInRange = React.useMemo(() => {
    if (rangeFrom === null || rangeTo === null || !dateOf) return data;
    return data.filter((r) => {
      const d = dateOf(r);
      return !!d && d >= rangeFrom && d <= rangeTo;
    });
  }, [data, dateOf, rangeFrom, rangeTo]);

  const allColumns = React.useMemo<ColumnDef<T, unknown>[]>(() => {
    // Every column but the status one filters on the value chosen in Filters (the status chips have their own).
    const withPick = columns.map((c) => (c.id === statusColumn || (c as { accessorKey?: string }).accessorKey === statusColumn || c.filterFn ? c : { ...c, filterFn: pickFilter as unknown as FilterFn<T> }));
    if (!rowActions || rowActions.length === 0) return withPick;
    return [
      ...withPick,
      {
        id: "_actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        enableHiding: false,
        enableSorting: false,
        cell: ({ row }) => {
          const visible = rowActions.filter((a) => !a.hidden?.(row.original));
          if (visible.length === 0) return null;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-9" aria-label={t("table.open_menu")} onClick={(e) => e.stopPropagation()}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                {visible.map((a) =>
                  a.href ? (
                    <DropdownMenuItem key={a.label} asChild>
                      <Link href={a.href(row.original)}>{a.label}</Link>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem key={a.label} variant={a.destructive ? "destructive" : "default"} onSelect={() => a.onSelect?.(row.original)}>
                      {a.label}
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ];
  }, [columns, rowActions, statusColumn]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table is not compiler-safe; this component opts out ("use no memo")
  const table = useReactTable({
    data: rowsInRange,
    columns: allColumns,
    state: { sorting, columnFilters, columnVisibility, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId,
    initialState: { pagination: { pageSize } },
    globalFilterFn: (row, _columnId, filterValue) => {
      const q = String(filterValue ?? "").toLowerCase();
      if (!q) return true;
      const keys = searchKeys ?? (Object.keys(row.original) as (keyof T & string)[]);
      return keys.some((k) => String(row.original[k] ?? "").toLowerCase().includes(q));
    },
  });

  // Filters by column: each column with a short list of values (vehicle, driver, type, provider...) gets a
  // choice of its values. Dates, amounts and long texts are left to the date filter and the search.
  const columnChoices = table
    .getAllLeafColumns()
    .filter((c) => c.id !== "_actions" && c.id !== statusColumn && c.getCanFilter() && (c.columnDef.meta as { filter?: boolean } | undefined)?.filter !== false)
    .map((c) => {
      const counts = new Map<string, number>();
      for (const r of table.getCoreRowModel().rows) for (const x of cellTexts(r.getValue(c.id))) counts.set(x, (counts.get(x) ?? 0) + 1);
      const values = [...counts.keys()];
      const forced = (c.columnDef.meta as { filter?: boolean } | undefined)?.filter === true;
      const usable =
        forced ||
        (values.length >= 2 &&
          values.length <= 80 &&
          values.length < Math.max(3, table.getCoreRowModel().rows.length) &&
          !values.every((x) => NUMBER_TEXT.test(x)) &&
          !values.some((x) => DATE_TEXT.test(x)) &&
          values.reduce((s, x) => s + x.length, 0) / Math.max(1, values.length) <= 48);
      const header = c.columnDef.header;
      return usable ? { id: c.id, label: typeof header === "string" ? header : c.id, values: values.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) } : null;
    })
    .filter((x): x is { id: string; label: string; values: string[] } => !!x);
  const activeFilters = columnFilters.filter((f) => f.id !== statusColumn && f.value !== undefined && f.value !== "");

  const statusFilter = statusColumn ? (table.getColumn(statusColumn)?.getFilterValue() as string | undefined) : undefined;
  const statuses = statusOptions ?? (statusColumn ? Array.from(new Set(data.map((d) => String(d[statusColumn] ?? "")).filter(Boolean))) : []);

  /** The Total row of the rows shown (all pages): its label in the first column that is not a sum. */
  function totalRow(): ExportRow | undefined {
    const shown = table.getFilteredRowModel().rows;
    if (!totals || shown.length === 0) return undefined;
    const visible = table.getVisibleLeafColumns().filter((c) => c.id !== "_actions");
    const sums = visible.filter((c) => totals[c.id]).map((c) => [c.id, shown.reduce((s, r) => s + (Number(r.getValue(c.id)) || 0), 0)] as const);
    const label = visible.find((c) => !totals[c.id]);
    return sums.length ? { ...(label ? { [label.id]: t("common.total") } : {}), ...Object.fromEntries(sums) } : undefined;
  }

  async function doExport(kind: "csv" | "xlsx" | "pdf") {
    const visible = table.getVisibleLeafColumns().filter((c) => c.id !== "_actions");
    const cols: ExportColumn[] = visible.map((c) => {
      const header = c.columnDef.header;
      return { key: c.id, header: typeof header === "string" ? header : c.id };
    });
    const shown = table.getFilteredRowModel().rows;
    const rows = shown.flatMap((r) => {
      const exported: ExportRow = Object.fromEntries(visible.map((c) => [c.id, r.getValue(c.id)]));
      return exportExpand ? exportExpand(r.original, exported) : [exported];
    });
    const end = { total: totalRow(), count: shown.length };
    if (kind === "csv") exportCsv(cols, rows, exportName, end);
    else {
      const ctx = { brand: session.brand, printedBy: session.fullName };
      if (kind === "xlsx") await exportExcel(cols, rows, exportName, exportTitle, ctx, end);
      else await exportPdf(cols, rows, exportName, exportTitle, ctx, end);
    }
  }

  const filtered = table.getFilteredRowModel().rows.length;
  const pageCount = table.getPageCount();
  const total = totalRow();

  return (
    <div className="page-card overflow-hidden">
      <div className="flex flex-col gap-2 border-b p-3 md:flex-row md:items-center">
        <div className="relative flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={globalFilter} onChange={(e) => setGlobalFilter(e.target.value)} placeholder={t("table.search")} aria-label={t("table.search")} className="h-10 pl-9" />
        </div>
        {columnChoices.length ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" className={cn("h-10", activeFilters.length && "border-primary text-primary")}>
                <Filter /> {t("table.filters")}
                {activeFilters.length ? <span className="ml-0.5 rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground tabular-nums">{activeFilters.length}</span> : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[min(92vw,40rem)] p-0">
              <div className="flex items-center justify-between border-b px-4 py-3">
                <p className="text-sm font-semibold">{t("table.filter_by_column")}</p>
                {activeFilters.length ? (
                  <Button variant="ghost" size="sm" onClick={() => setColumnFilters((f) => f.filter((x) => x.id === statusColumn))}>
                    <X /> {t("common.clear_filters")}
                  </Button>
                ) : null}
              </div>
              <div className="grid max-h-[60vh] gap-3 overflow-y-auto p-4 sm:grid-cols-2">
                {columnChoices.map((c) => {
                  const current = (table.getColumn(c.id)?.getFilterValue() as string | undefined) ?? "";
                  return (
                    <label key={c.id} className="space-y-1.5 text-sm">
                      <span className="block text-xs font-medium text-muted-foreground">{c.label}</span>
                      <Select value={current || "__all"} onValueChange={(v) => table.getColumn(c.id)?.setFilterValue(v === "__all" ? undefined : v)}>
                        <SelectTrigger className={cn("h-10 w-full", current && "border-primary")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          <SelectItem value="__all">{t("table.all_values")}</SelectItem>
                          {c.values.map((v) => (
                            <SelectItem key={v} value={v}>
                              {v}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </label>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
        {statusColumn && statuses.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("common.status")}>
            {statuses.map((s) => {
              const active = statusFilter === s;
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={active}
                  onClick={() => table.getColumn(statusColumn)?.setFilterValue(active ? undefined : s)}
                  className={cn("rounded-full border px-1 py-0.5 transition-colors", active ? "border-primary ring-2 ring-primary/30" : "border-transparent hover:border-border")}
                >
                  <StatusChip status={s} label={statusLabel?.(s)} />
                </button>
              );
            })}
            {statusFilter ? (
              <Button variant="ghost" size="sm" onClick={() => table.getColumn(statusColumn)?.setFilterValue(undefined)}>
                <X /> {t("common.clear_filters")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {dateFilter && dateOf && !inHeader ? <DateRangeFilter value={dateValue} onChange={setDateValue} /> : null}
        <div className="ml-auto flex items-center gap-2">
          {toolbar}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-10">
                <Settings2 /> <span className="hidden sm:inline">{t("common.columns")}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-[70vh] w-60 overflow-y-auto">
              <DropdownMenuLabel>{t("table.toggle_columns")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {/* The menu stays open so several columns can be hidden or shown in one go. Hidden
                  columns come back when the page is reloaded. */}
              {table
                .getAllLeafColumns()
                .filter((c) => c.getCanHide())
                .map((c) => (
                  <DropdownMenuCheckboxItem key={c.id} checked={c.getIsVisible()} onCheckedChange={(v) => c.toggleVisibility(!!v)} onSelect={(e) => e.preventDefault()}>
                    {typeof c.columnDef.header === "string" ? c.columnDef.header : c.id}
                  </DropdownMenuCheckboxItem>
                ))}
              {table.getAllLeafColumns().some((c) => c.getCanHide() && !c.getIsVisible()) ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={(e) => { e.preventDefault(); table.resetColumnVisibility(); }}>{t("table.show_all_columns")}</DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {canExport ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="h-10">
                  <Download /> <span className="hidden sm:inline">{t("common.export")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => doExport("csv")}>{t("common.export_csv")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => doExport("xlsx")}>{t("common.export_excel")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => doExport("pdf")}>{t("common.export_pdf")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      {activeFilters.length ? (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2">
          {activeFilters.map((f) => {
            const label = columnChoices.find((c) => c.id === f.id)?.label ?? f.id;
            return (
              <span key={f.id} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-card py-0.5 pr-1 pl-3 text-xs">
                <span className="text-muted-foreground">{label}:</span>
                <span className="font-medium">{String(f.value)}</span>
                <button type="button" className="rounded-full p-0.5 hover:bg-muted" aria-label={t("table.remove_filter", { name: label })} onClick={() => table.getColumn(f.id)?.setFilterValue(undefined)}>
                  <X className="size-3.5" />
                </button>
              </span>
            );
          })}
          <Button variant="ghost" size="sm" className="h-7" onClick={() => setColumnFilters((x) => x.filter((y) => y.id === statusColumn))}>
            {t("common.clear_filters")}
          </Button>
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <Table className={dense ? "text-xs" : undefined}>
          <TableHeader className="sticky top-0 z-10 bg-card">
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h) => {
                  const canSort = h.column.getCanSort();
                  const sorted = h.column.getIsSorted();
                  return (
                    <TableHead key={h.id} className={cn("whitespace-nowrap", alignClass(h.column.id))}>
                      {h.isPlaceholder ? null : canSort ? (
                        <button type="button" className="inline-flex items-center gap-1 font-semibold hover:text-foreground" onClick={h.column.getToggleSortingHandler()} aria-label={sorted === "asc" ? t("table.sort_desc") : t("table.sort_asc")}>
                          <span className="th-text">{flexRender(h.column.columnDef.header, h.getContext())}</span>
                          {sorted === "asc" ? <ArrowUp className="size-3.5" /> : sorted === "desc" ? <ArrowDown className="size-3.5" /> : <ArrowUpDown className="size-3.5 opacity-40" />}
                        </button>
                      ) : (
                        <span className="th-text">{flexRender(h.column.columnDef.header, h.getContext())}</span>
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={allColumns.length} className="h-48">
                  <div className="flex flex-col items-center justify-center gap-2 text-center">
                    <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <Inbox className="size-5" aria-hidden="true" />
                    </span>
                    <p className="text-sm font-medium">{emptyTitle ?? (data.length === 0 ? t("common.empty_title") : t("table.no_results"))}</p>
                    {data.length === 0 ? <p className="text-xs text-muted-foreground">{emptyDescription ?? t("common.empty_description")}</p> : null}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              table.getRowModel().rows.map((row) => {
                const href = rowHref?.(row.original);
                const activate = href
                  ? () => {
                      startNavigationProgress();
                      router.push(href);
                    }
                  : onRowClick
                    ? () => onRowClick(row.original)
                    : undefined;
                return (
                  <TableRow
                    key={row.id}
                    className={activate ? "cursor-pointer" : undefined}
                    onClick={activate}
                    onKeyDown={activate ? (e) => { if (e.key === "Enter") activate(); } : undefined}
                    tabIndex={activate ? 0 : undefined}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className={cn("whitespace-nowrap", dense && "py-1.5", alignClass(cell.column.id), alignOf.get(cell.column.id) && "tabular-nums")}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            )}
          </TableBody>
          {total ? (
            <TableFooter>
              <TableRow>
                {table.getVisibleLeafColumns().map((c) => (
                  <TableCell key={c.id} className={cn("font-semibold whitespace-nowrap tabular-nums", alignClass(c.id))}>
                    {c.id in total ? (totals?.[c.id]?.(total[c.id] as number) ?? String(total[c.id])) : null}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>

      <div className="flex flex-col gap-2 border-t p-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span>{t("common.results", { count: filtered })}</span>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline">{t("common.rows_per_page")}</span>
          <Select value={String(table.getState().pagination.pageSize)} onValueChange={(v) => table.setPageSize(Number(v))}>
            <SelectTrigger className="h-9 w-20" aria-label={t("common.rows_per_page")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[10, 20, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="tabular-nums">{t("common.page_of", { page: table.getState().pagination.pageIndex + 1, pages: Math.max(1, pageCount) })}</span>
          <Button variant="outline" size="icon" className="size-9" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} aria-label={t("common.previous")}>
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="icon" className="size-9" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} aria-label={t("common.next")}>
            <ChevronRight />
          </Button>
        </div>
      </div>
    </div>
  );
}
