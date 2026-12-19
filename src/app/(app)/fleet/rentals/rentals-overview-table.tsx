"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/patterns/data-table";
import { formatDate, formatNumber, formatTzs } from "@/lib/utils";
import { t } from "@/i18n";

export type OverviewRental = {
  id: string;
  method: string;
  registration: string | null;
  vehicle_type: string | null;
  customer: string | null;
  date_from: string;
  date_to: string | null;
  rental_days: number | null;
  km_run: number | null;
  total_tzs: number | null;
};

type Row = OverviewRental & Record<string, unknown>;

/** The rentals of the dates in the top bar, with search, filters (company, type, charged by), export and a total. */
export function RentalsOverviewTable({ rows }: { rows: OverviewRental[] }) {
  const columns: ColumnDef<Row, unknown>[] = [
    { id: "registration", header: t("rentals.registration"), accessorFn: (r) => r.registration ?? "", cell: ({ row }) => <span className="font-medium">{row.original.registration}</span> },
    { id: "customer", header: t("rentals.rental_company"), accessorFn: (r) => r.customer ?? "" },
    { id: "vehicle_type", header: t("rentals.vehicle_type"), accessorFn: (r) => r.vehicle_type ?? "" },
    { id: "method", header: t("rentals.settings.charged_by"), accessorFn: (r) => t(`rentals.method.${r.method}`) },
    {
      id: "period",
      header: t("rentals.period"),
      accessorFn: (r) => [formatDate(r.date_from), r.date_to ? formatDate(r.date_to) : ""].filter(Boolean).join(" - "),
      meta: { filter: false },
      sortingFn: (a, b) => String(a.original.date_from).localeCompare(String(b.original.date_from)),
    },
    {
      id: "days_km",
      header: t("rentals.overview.days_km"),
      accessorFn: (r) => (r.method === "daily" ? Number(r.rental_days ?? 0) : Number(r.km_run ?? 0)),
      meta: { filter: false },
      cell: ({ row }) => {
        const r = row.original;
        return <span className="tabular-nums">{r.method === "daily" ? t("rentals.overview.days", { count: formatNumber(Number(r.rental_days ?? 0), 1) }) : r.km_run === null ? "—" : `${formatNumber(Number(r.km_run))} km`}</span>;
      },
    },
    { id: "total_tzs", header: t("rentals.total"), accessorFn: (r) => Number(r.total_tzs ?? 0), meta: { filter: false }, cell: ({ row }) => <span className="tabular-nums">{formatTzs(row.original.total_tzs ?? 0)}</span> },
  ];
  return (
    <DataTable<Row>
      columns={columns}
      data={rows as Row[]}
      getRowId={(r) => r.id}
      searchKeys={["registration", "customer", "vehicle_type"]}
      dateFilter={false}
      rowHref={(r) => `/fleet/rentals/${r.method === "daily" ? "daily" : "km"}/${r.id}`}
      totals={{ total_tzs: formatTzs }}
      canExport
      exportName="rentals"
      exportTitle={t("rentals.title")}
    />
  );
}
