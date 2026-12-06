import { BadgeCheck, Gauge, ShieldCheck, Wrench } from "lucide-react";
import { StatCard } from "@/components/patterns/stat-card";
import type { Tone } from "@/components/patterns/tone";
import { daysFromNowISO, formatNumber, todayISO } from "@/lib/utils";
import { PageHeader } from "@/components/shell/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { VehiclesTable, type VehicleRow } from "./vehicles-table";
import { t } from "@/i18n";

export default async function FleetPage() {
  const session = await requirePermission("fleet.details", "view");
  const supabase = await createClient();

  const [{ data: vehicles }, { data: safety }, { data: insurance }, { data: inspections }, { data: schedules }, { data: activity }] = await Promise.all([
    supabase.from("vehicles").select("*, site:sites(name)").is("deleted_at", null).order("registration"),
    supabase.from("v_vehicle_safety").select("*"),
    supabase.from("vehicle_insurance").select("vehicle_id, end_date").is("deleted_at", null).order("end_date", { ascending: false }),
    supabase.from("vehicle_inspections").select("vehicle_id, kind, renewal_date").eq("kind", "third_party").is("deleted_at", null).order("renewal_date", { ascending: false }),
    supabase.from("service_schedules").select("vehicle_id, next_service_km, next_service_date").is("deleted_at", null).order("created_at", { ascending: false }),
    supabase.from("v_vehicle_activity").select("vehicle_id, third_party_next"),
  ]);
  // Third-party inspection: the later of the fleet record and the inspections module.
  const tpActivity = new Map(((activity ?? []) as { vehicle_id: string; third_party_next: string | null }[]).map((a) => [a.vehicle_id, a.third_party_next]));

  const safetyMap = new Map((safety ?? []).map((s: { vehicle_id: string; not_safe_for_use: boolean; open_anomalies: number }) => [s.vehicle_id, s]));
  const latest = <T extends { vehicle_id: string }>(rows: T[] | null) => {
    const m = new Map<string, T>();
    for (const r of rows ?? []) if (!m.has(r.vehicle_id)) m.set(r.vehicle_id, r);
    return m;
  };
  const insMap = latest((insurance ?? []) as { vehicle_id: string; end_date: string }[]);
  const thirdMap = latest(((inspections ?? []) as { vehicle_id: string; kind: string; renewal_date: string }[]).filter((i) => i.kind === "third_party"));
  const schedMap = latest((schedules ?? []) as { vehicle_id: string; next_service_km: number | null; next_service_date: string | null }[]);

  const rows: VehicleRow[] = ((vehicles ?? []) as Record<string, unknown>[]).map((v) => ({
    id: v.id as string,
    registration: v.registration as string,
    vehicle_type: (v.vehicle_type as string | null) ?? null,
    make: v.make as string,
    model: v.model as string,
    yom: v.yom as number | null,
    location: (v.location as string) ?? (v.site as { name?: string } | null)?.name ?? null,
    odometer_km: v.odometer_km as number,
    owner_name: (v.owner_name as string) ?? null,
    status: v.status as string,
    status_reason: (v.status_reason as string) ?? null,
    not_safe: safetyMap.get(v.id as string)?.not_safe_for_use ?? false,
    insurance_end: insMap.get(v.id as string)?.end_date ?? null,
    third_party_next: [thirdMap.get(v.id as string)?.renewal_date ?? null, tpActivity.get(v.id as string) ?? null].filter((d): d is string => !!d).sort().pop() ?? null,
    next_service_km: schedMap.get(v.id as string)?.next_service_km ?? null,
  }));

  // Summary cards: insurance, third-party inspection, driver OSHA retests and vehicle status.
  const today = todayISO();
  const in30 = daysFromNowISO(30);
  const dueCounts = (dates: (string | null)[]) => ({
    valid: dates.filter((d) => d && d > in30).length,
    soon: dates.filter((d) => d && d >= today && d <= in30).length,
    expired: dates.filter((d) => d && d < today).length,
    missing: dates.filter((d) => !d).length,
  });
  const ins = dueCounts(rows.map((r) => r.insurance_end));
  const tp = dueCounts(rows.map((r) => r.third_party_next));
  // Maintenance schedule: the next service by km (500 km ahead is "due soon") or by date (30 days).
  const service = { valid: 0, soon: 0, expired: 0, missing: 0 };
  for (const r of rows) {
    const sch = schedMap.get(r.id);
    if (!sch || (sch.next_service_km == null && !sch.next_service_date)) {
      service.missing++;
      continue;
    }
    const left = sch.next_service_km == null ? null : Number(sch.next_service_km) - Number(r.odometer_km ?? 0);
    const date = sch.next_service_date;
    if ((left !== null && left < 0) || (date && date < today)) service.expired++;
    else if ((left !== null && left <= 500) || (date && date <= in30)) service.soon++;
    else service.valid++;
  }
  const inUse = rows.filter((r) => r.status === "in_service" && !r.not_safe).length;
  const notSafe = rows.filter((r) => r.status === "in_service" && r.not_safe).length;
  const outOfUse = rows.filter((r) => r.status === "out_of_service").length;
  const breakdown = (c: { valid: number; soon: number; expired: number; missing: number }) => (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
      <li className="text-success">{t("fleet.summary.valid", { count: c.valid })}</li>
      <li className={c.soon ? "font-medium text-warning" : "text-muted-foreground"}>{t("fleet.summary.soon", { count: c.soon })}</li>
      <li className={c.expired ? "font-medium text-danger" : "text-muted-foreground"}>{t("fleet.summary.expired", { count: c.expired })}</li>
      <li className="text-muted-foreground">{t("fleet.summary.missing", { count: c.missing })}</li>
    </ul>
  );
  const tone = (c: { soon: number; expired: number }, base: Tone): Tone => (c.expired ? "red" : c.soon ? "amber" : base);

  const max = session.subscription?.maxVehicles ?? null;
  const atLimit = !session.permissions.isOwner && max !== null && rows.length >= max;

  return (
    <>
      <PageHeader
        title={t("fleet.title")}
        description={t("fleet.description")}
      />
      {/* Only when the package is full (the Add vehicle button is in the top bar). */}
      {atLimit ? <div className="rounded-xl border border-warning/50 bg-warning-bg p-3 text-sm font-medium text-warning">{t("subscription.vehicle_limit_reached", { max })}</div> : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard title={t("fleet.summary.insurance")} value={`${formatNumber(rows.length - ins.expired - ins.missing)} / ${formatNumber(rows.length)}`} href="#vehicle-list" icon={ShieldCheck} tone={tone(ins, "green")}>
          {breakdown(ins)}
        </StatCard>
        <StatCard title={t("fleet.summary.third_party")} value={`${formatNumber(rows.length - tp.expired - tp.missing)} / ${formatNumber(rows.length)}`} href="#vehicle-list" icon={BadgeCheck} tone={tone(tp, "blue")}>
          {breakdown(tp)}
        </StatCard>
        <StatCard title={t("fleet.summary.maintenance")} value={`${formatNumber(service.valid + service.soon)} / ${formatNumber(rows.length)}`} href="#vehicle-list" icon={Wrench} tone={tone(service, "purple")}>
          {breakdown(service)}
        </StatCard>
        <StatCard title={t("fleet.summary.status")} value={`${formatNumber(inUse)} / ${formatNumber(rows.length)}`} href="#vehicle-list" icon={Gauge} tone={notSafe ? "red" : outOfUse ? "amber" : "green"}>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            <li className="text-success">{t("fleet.summary.in_use", { count: inUse })}</li>
            <li className={outOfUse ? "font-medium text-warning" : "text-muted-foreground"}>{t("fleet.summary.out_of_use", { count: outOfUse })}</li>
            {notSafe ? <li className="col-span-2 font-medium text-danger">{t("fleet.summary.not_safe", { count: notSafe })}</li> : null}
          </ul>
        </StatCard>
      </div>
      <div id="vehicle-list" className="scroll-mt-20">
        <VehiclesTable rows={rows} />
      </div>
    </>
  );
}
