import { PageHeader } from "@/components/shell/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { ReportBuilder, type Preset } from "./report-builder";
import { t } from "@/i18n";

export default async function ReportsPage() {
  const session = await requirePermission("expenses.reports", "view");
  const supabase = await createClient();
  const [{ data: presets }, { data: vehicles }, { data: drivers }] = await Promise.all([
    supabase.from("report_presets").select("id, name, report_type, filters").is("deleted_at", null).order("name"),
    supabase.from("vehicles").select("id, registration, make, model").is("deleted_at", null).order("registration"),
    supabase.from("drivers").select("id, full_name").is("deleted_at", null).order("full_name"),
  ]);
  // Cost reports (one row per vehicle and month, from Km start to Odometer, then the costs), then the others.
  const types = ["fleet_cost", "fuel", "maintenance", "repair", "tyres", "car_wash", "compliance", "training", "leave", "timesheet", "safety", "incidents"].filter((ty) => {
    const res: Record<string, string> = { fuel: "expenses.fuel", fleet_cost: "expenses", maintenance: "expenses.maintenance", repair: "expenses.maintenance", tyres: "expenses.tyres", car_wash: "expenses.washing", compliance: "fleet", training: "expenses.trainings", leave: "expenses.leave", timesheet: "expenses.timesheet", safety: "expenses.safety", incidents: "expenses.safety" };
    return session.can(res[ty]!, "view");
  });
  return (
    <>
      <PageHeader title={t("expenses.reports.title")} description={t("expenses.reports.description")} />
      <ReportBuilder
        types={types}
        presets={(presets ?? []) as Preset[]}
        vehicles={(vehicles ?? []) as { id: string; registration: string; make: string | null; model: string | null }[]}
        drivers={(drivers ?? []) as { id: string; full_name: string }[]}
        canExport={session.can("expenses.reports", "export")}
        canIncidents={session.can("expenses.safety", "view")}
        companyId={session.profile.company_id!}
      />
    </>
  );
}
