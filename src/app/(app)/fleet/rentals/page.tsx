import Link from "next/link";
import { CalendarDays, Gauge, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { HeaderDates } from "@/components/shell/header-tools";
import { StatCard } from "@/components/patterns/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { rangeFromParams } from "@/lib/date-range";
import { formatDate, formatNumber, formatTzs } from "@/lib/utils";
import { t } from "@/i18n";

type Rental = {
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

/**
 * Vehicle rentals (vehicles we hire from other companies): KM based, Daily and Settings, and the rentals
 * of the dates chosen in the top bar (the current month when the page opens; "any date" shows all).
 */
export default async function Page({ searchParams }: PageProps<"/fleet/rentals">) {
  await requirePermission("fleet.rentals", "view");
  const sp = await searchParams;
  const range = rangeFromParams(sp, { defaultMonth: true });
  const supabase = await createClient();

  let q = supabase
    .from("vehicle_rentals")
    .select("id, method, registration, vehicle_type, customer, date_from, date_to, rental_days, km_run, total_tzs")
    .is("deleted_at", null)
    .order("date_from", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(2000);
  if (range) q = q.gte("date_from", range.from).lte("date_from", range.to);
  const [{ data: rentals }, { count: cards }, { count: companies }] = await Promise.all([
    q,
    supabase.from("rental_rate_cards").select("id", { count: "exact", head: true }).is("deleted_at", null),
    supabase.from("rental_companies").select("id", { count: "exact", head: true }).is("deleted_at", null),
  ]);
  const rows = (rentals ?? []) as Rental[];
  const label = range?.label ?? t("rentals.overview.any_date");
  const sum = (daily: boolean) => {
    const of = rows.filter((r) => (r.method === "daily") === daily);
    return { count: of.length, total: of.reduce((s, r) => s + Number(r.total_tzs ?? 0), 0) };
  };
  const km = sum(false);
  const daily = sum(true);
  const total = km.total + daily.total;

  return (
    <>
      <HeaderDates defaultMonth />
      <PageHeader title={t("rentals.title")} description={t("rentals.description")} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard title={t("rentals.km.title")} value={formatTzs(km.total)} sub={t("rentals.overview.count_in", { count: formatNumber(km.count), label })} href="/fleet/rentals/km" icon={Gauge} tone="blue" />
        <StatCard title={t("rentals.daily.title")} value={formatTzs(daily.total)} sub={t("rentals.overview.count_in", { count: formatNumber(daily.count), label })} href="/fleet/rentals/daily" icon={CalendarDays} tone="green" />
        <StatCard
          title={t("rentals.settings.title")}
          value={t("rentals.settings.count", { cards: formatNumber(cards ?? 0) })}
          sub={t("rentals.settings.companies", { count: formatNumber(companies ?? 0) })}
          href="/fleet/rentals/settings"
          icon={Settings2}
          tone="slate"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("rentals.overview.table_title", { label })}</CardTitle>
          <CardDescription>{t("rentals.overview.table_hint")}</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("rentals.overview.none_in", { label })}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("rentals.registration")}</TableHead>
                  <TableHead>{t("rentals.rental_company")}</TableHead>
                  <TableHead>{t("rentals.vehicle_type")}</TableHead>
                  <TableHead>{t("rentals.settings.charged_by")}</TableHead>
                  <TableHead>{t("rentals.period")}</TableHead>
                  <TableHead className="text-right">{t("rentals.overview.days_km")}</TableHead>
                  <TableHead className="text-right">{t("rentals.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link href={`/fleet/rentals/${r.method === "daily" ? "daily" : "km"}/${r.id}`} className="font-medium hover:underline">
                        {r.registration}
                      </Link>
                    </TableCell>
                    <TableCell>{r.customer}</TableCell>
                    <TableCell>{r.vehicle_type ?? "—"}</TableCell>
                    <TableCell>{t(`rentals.method.${r.method}`)}</TableCell>
                    <TableCell className="whitespace-nowrap">{[formatDate(r.date_from), r.date_to ? formatDate(r.date_to) : ""].filter(Boolean).join(" - ")}</TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums">
                      {r.method === "daily" ? t("rentals.overview.days", { count: formatNumber(Number(r.rental_days ?? 0), 1) }) : r.km_run === null ? "—" : `${formatNumber(Number(r.km_run))} km`}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatTzs(r.total_tzs ?? 0)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={6}>{t("rentals.overview.total_of", { count: formatNumber(rows.length) })}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatTzs(total)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </CardContent>
      </Card>
    </>
  );
}
