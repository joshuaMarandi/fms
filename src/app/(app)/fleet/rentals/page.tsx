import { CalendarDays, Gauge, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard } from "@/components/patterns/stat-card";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatNumber, formatTzs, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/** Vehicle rentals (vehicles we hire from other companies): KM based, Daily and Settings. */
export default async function Page() {
  await requirePermission("fleet.rentals", "view");
  const supabase = await createClient();
  const month = `${todayISO().slice(0, 7)}-01`;

  const [{ data: rentals }, { count: cards }, { count: companies }] = await Promise.all([
    supabase.from("vehicle_rentals").select("method, date_from, total_tzs").is("deleted_at", null).gte("date_from", month),
    supabase.from("rental_rate_cards").select("id", { count: "exact", head: true }).is("deleted_at", null),
    supabase.from("rental_companies").select("id", { count: "exact", head: true }).is("deleted_at", null),
  ]);
  const rows = (rentals ?? []) as { method: string; total_tzs: number | null }[];
  const sum = (daily: boolean) => {
    const of = rows.filter((r) => (r.method === "daily") === daily);
    return { count: of.length, total: of.reduce((s, r) => s + Number(r.total_tzs ?? 0), 0) };
  };
  const km = sum(false);
  const daily = sum(true);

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
    </>
  );
}
