import Link from "next/link";
import { CalendarDays, Gauge, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard } from "@/components/patterns/stat-card";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatNumber, formatTzs, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

type Rental = {
  id: string;
  method: string;
  registration: string | null;
  vehicle_type: string | null;
  customer: string | null;
  rental_company_id: string | null;
  date_from: string;
  date_to: string | null;
  total_tzs: number | null;
};

/** Vehicle rentals (vehicles we hire from other companies): KM based, Daily and Settings. */
export default async function Page() {
  await requirePermission("fleet.rentals", "view");
  const supabase = await createClient();
  const today = todayISO();
  const month = `${today.slice(0, 7)}-01`;
  const year = `${today.slice(0, 4)}-01-01`;

  const [{ data: rentals }, { data: latest }, { count: cards }, { count: companies }] = await Promise.all([
    // This year's rentals (this month's are among them).
    supabase.from("vehicle_rentals").select("id, method, registration, vehicle_type, customer, rental_company_id, date_from, date_to, total_tzs").is("deleted_at", null).gte("date_from", year).limit(5000),
    supabase.from("vehicle_rentals").select("id, method, registration, vehicle_type, customer, rental_company_id, date_from, date_to, total_tzs").is("deleted_at", null).order("date_from", { ascending: false }).order("created_at", { ascending: false }).limit(8),
    supabase.from("rental_rate_cards").select("id", { count: "exact", head: true }).is("deleted_at", null),
    supabase.from("rental_companies").select("id", { count: "exact", head: true }).is("deleted_at", null),
  ]);
  const rows = (rentals ?? []) as Rental[];
  const thisMonth = rows.filter((r) => r.date_from >= month);
  const sum = (daily: boolean) => {
    const of = thisMonth.filter((r) => (r.method === "daily") === daily);
    return { count: of.length, total: of.reduce((s, r) => s + Number(r.total_tzs ?? 0), 0) };
  };
  const km = sum(false);
  const daily = sum(true);

  // This year by rental company: KM and daily spend.
  const byCompany = new Map<string, { name: string; count: number; km: number; daily: number }>();
  for (const r of rows) {
    const key = r.rental_company_id ?? r.customer ?? "";
    const c = byCompany.get(key) ?? { name: r.customer ?? "", count: 0, km: 0, daily: 0 };
    c.count++;
    if (r.method === "daily") c.daily += Number(r.total_tzs ?? 0);
    else c.km += Number(r.total_tzs ?? 0);
    byCompany.set(key, c);
  }
  const companyRows = [...byCompany.values()].sort((a, b) => b.km + b.daily - (a.km + a.daily));
  const yearKm = companyRows.reduce((s, c) => s + c.km, 0);
  const yearDaily = companyRows.reduce((s, c) => s + c.daily, 0);
  const recent = (latest ?? []) as Rental[];

  return (
    <>
      <PageHeader title={t("rentals.title")} description={t("rentals.description")} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard title={t("rentals.km.title")} value={formatTzs(km.total)} sub={t("rentals.this_month", { count: formatNumber(km.count) })} href="/fleet/rentals/km" icon={Gauge} tone="blue" />
        <StatCard title={t("rentals.daily.title")} value={formatTzs(daily.total)} sub={t("rentals.this_month", { count: formatNumber(daily.count) })} href="/fleet/rentals/daily" icon={CalendarDays} tone="green" />
        <StatCard
          title={t("rentals.settings.title")}
          value={t("rentals.settings.count", { cards: formatNumber(cards ?? 0) })}
          sub={t("rentals.settings.companies", { count: formatNumber(companies ?? 0) })}
          href="/fleet/rentals/settings"
          icon={Settings2}
          tone="slate"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("rentals.overview.by_company")}</CardTitle>
            <CardDescription>{t("rentals.overview.by_company_hint", { year: today.slice(0, 4) })}</CardDescription>
          </CardHeader>
          <CardContent>
            {companyRows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t("rentals.overview.none_this_year")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("rentals.rental_company")}</TableHead>
                    <TableHead className="text-right">{t("rentals.overview.rentals")}</TableHead>
                    <TableHead className="text-right">{t("rentals.overview.km")}</TableHead>
                    <TableHead className="text-right">{t("rentals.overview.daily")}</TableHead>
                    <TableHead className="text-right">{t("rentals.total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {companyRows.map((c) => (
                    <TableRow key={c.name}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(c.count)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatTzs(c.km)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatTzs(c.daily)}</TableCell>
                      <TableCell className="text-right font-medium tabular-nums">{formatTzs(c.km + c.daily)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableCell>{t("common.total")}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(rows.length)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatTzs(yearKm)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatTzs(yearDaily)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatTzs(yearKm + yearDaily)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("rentals.overview.latest")}</CardTitle>
            <CardDescription>{t("rentals.overview.latest_hint")}</CardDescription>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t("rentals.overview.none")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("rentals.registration")}</TableHead>
                    <TableHead>{t("rentals.rental_company")}</TableHead>
                    <TableHead>{t("rentals.method")}</TableHead>
                    <TableHead>{t("rentals.period")}</TableHead>
                    <TableHead className="text-right">{t("rentals.total")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recent.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link href={`/fleet/rentals/${r.method === "daily" ? "daily" : "km"}/${r.id}`} className="font-medium hover:underline">
                          {r.registration}
                        </Link>
                        {r.vehicle_type ? <span className="block text-xs text-muted-foreground">{r.vehicle_type}</span> : null}
                      </TableCell>
                      <TableCell>{r.customer}</TableCell>
                      <TableCell>{t(`rentals.method.${r.method}`)}</TableCell>
                      <TableCell className="whitespace-nowrap">{[formatDate(r.date_from), r.date_to ? formatDate(r.date_to) : ""].filter(Boolean).join(" - ")}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatTzs(r.total_tzs ?? 0)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
