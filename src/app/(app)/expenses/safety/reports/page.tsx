import { PageHeader } from "@/components/shell/page-header";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MonthlyLineChart, Widget } from "@/app/(app)/dashboard/charts";
import { ExportMenu } from "@/components/patterns/export-menu";
import { YearPicker } from "@/components/timesheet/period-pickers";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { SummaryOptions } from "@/lib/export";
import { formatNumber, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/** One month of the safety report (generate_report 'safety'). */
type Month = {
  month: string;
  km_run: number;
  incidents: number;
  near_misses: number;
  cat_c: number;
  cat_m: number;
  cat_s: number;
  cat_o: number;
  injuries: number;
  fatalities: number;
  open: number;
  closed: number;
  incidents_per_100k_km: number | null;
  injuries_per_100k_km: number | null;
  fatalities_per_100k_km: number | null;
};
const COUNTS = ["km_run", "incidents", "near_misses", "cat_c", "cat_m", "cat_s", "cat_o", "injuries", "fatalities", "open", "closed"] as const;
const RATES = ["incidents_per_100k_km", "injuries_per_100k_km", "fatalities_per_100k_km"] as const;
const col = (k: string) => t(`expenses.reports.safety.col.${k}`);
const per100k = (n: number, km: number) => (km > 0 ? (n * 100000) / km : null);
const rate = (v: number | null) => (v === null ? "—" : formatNumber(v, 2));
const monthLabel = (m: string) => new Date(m).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

const SUMMARY: SummaryOptions = {
  by: null,
  cards: ["km_run", "incidents", "near_misses", "injuries", "fatalities"],
  rates: [
    { label: "Incidents per 100,000 km", num: "incidents", den: "km_run", times: 100000 },
    { label: "Injuries per 100,000 km", num: "injuries", den: "km_run", times: 100000 },
    { label: "Fatalities per 100,000 km", num: "fatalities", den: "km_run", times: 100000 },
  ],
};

export default async function SafetyReportsPage({ searchParams }: PageProps<"/expenses/safety/reports">) {
  await requirePermission("expenses.safety.reports", "view");
  const sp = await searchParams;
  const today = todayISO();
  const thisYear = Number(today.slice(0, 4));
  const year = Number(sp.year) || thisYear;
  const to = year === thisYear ? today : `${year}-12-31`;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("generate_report", { p_type: "safety", p_filters: { from: `${year}-01-01`, to } });
  const rows = ((data ?? []) as Month[]).map((r) => ({ ...r, km_run: Number(r.km_run) })).sort((a, b) => a.month.localeCompare(b.month));
  const total = Object.fromEntries(COUNTS.map((k) => [k, rows.reduce((s, r) => s + Number(r[k] ?? 0), 0)])) as Record<(typeof COUNTS)[number], number>;
  const series = rows.map((r) => ({ label: new Date(r.month).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }), incidents: Number(r.incidents), injuries: Number(r.injuries), fatalities: Number(r.fatalities) }));

  const cards: { label: string; value: string; sub?: string }[] = [
    { label: col("km_run"), value: formatNumber(total.km_run) },
    { label: col("incidents"), value: formatNumber(total.incidents), sub: `${rate(per100k(total.incidents, total.km_run))} per 100,000 km` },
    { label: col("near_misses"), value: formatNumber(total.near_misses) },
    { label: col("injuries"), value: formatNumber(total.injuries), sub: `${rate(per100k(total.injuries, total.km_run))} per 100,000 km` },
    { label: col("fatalities"), value: formatNumber(total.fatalities), sub: `${rate(per100k(total.fatalities, total.km_run))} per 100,000 km` },
    { label: t("expenses.safety.crash_category"), value: `${total.cat_c} · ${total.cat_m} · ${total.cat_s} · ${total.cat_o}`, sub: "C · M · S · O" },
    { label: `${col("open")} / ${col("closed")}`, value: `${total.open} / ${total.closed}` },
  ];

  const exportCols = [{ key: "month", header: t("expenses.reports.col.month") }, ...[...COUNTS, ...RATES].map((k) => ({ key: k, header: col(k) }))];
  const exportRows = rows.map((r) => ({ ...r, month: monthLabel(r.month) }));
  const exportTotal = { month: "Total", ...total, incidents_per_100k_km: per100k(total.incidents, total.km_run), injuries_per_100k_km: per100k(total.injuries, total.km_run), fatalities_per_100k_km: per100k(total.fatalities, total.km_run) };

  return (
    <>
      <PageHeader title={t("expenses.safety.reports.title")} description={t("expenses.safety.reports.description")} />
      <YearPicker year={year} years={Array.from({ length: 7 }, (_, i) => thisYear - i)} />
      {error ? <p className="text-sm text-destructive">{error.message}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.label}>
            <CardHeader>
              <CardDescription>{c.label}</CardDescription>
              <CardTitle className="text-2xl tabular-nums">{c.value}</CardTitle>
              {c.sub ? <CardDescription className="text-xs">{c.sub}</CardDescription> : null}
            </CardHeader>
          </Card>
        ))}
      </div>
      <Widget title={t("dashboard.chart.incidents")} description={t("dashboard.chart.incidents_desc")} empty={series.length === 0}>
        <MonthlyLineChart data={series} series={[{ key: "incidents", label: t("dashboard.series.incidents") }, { key: "injuries", label: t("dashboard.series.injuries") }, { key: "fatalities", label: t("dashboard.series.fatalities") }]} />
      </Widget>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>{t("expenses.safety.reports.by_month", { year: String(year) })}</CardTitle>
          <ExportMenu size="sm" columns={exportCols} rows={exportRows} filename={`safety-report-${year}`} title={`${t("expenses.safety.reports.title")} ${year}`} end={{ total: exportTotal, summary: SUMMARY }} />
        </CardHeader>
        <div className="overflow-x-auto px-4 pb-4">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("expenses.reports.col.month")}</TableHead>
                {[...COUNTS, ...RATES].map((k) => (
                  <TableHead key={k} className="text-right">
                    {col(k)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.month}>
                  <TableCell>{monthLabel(r.month)}</TableCell>
                  {COUNTS.map((k) => (
                    <TableCell key={k} className="text-right tabular-nums">
                      {formatNumber(Number(r[k] ?? 0))}
                    </TableCell>
                  ))}
                  {RATES.map((k) => (
                    <TableCell key={k} className="text-right tabular-nums">
                      {rate(r[k] === null ? null : Number(r[k]))}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>Total</TableCell>
                {COUNTS.map((k) => (
                  <TableCell key={k} className="text-right tabular-nums">
                    {formatNumber(total[k])}
                  </TableCell>
                ))}
                <TableCell className="text-right tabular-nums">{rate(exportTotal.incidents_per_100k_km)}</TableCell>
                <TableCell className="text-right tabular-nums">{rate(exportTotal.injuries_per_100k_km)}</TableCell>
                <TableCell className="text-right tabular-nums">{rate(exportTotal.fatalities_per_100k_km)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      </Card>
    </>
  );
}
