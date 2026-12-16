import { PageHeader } from "@/components/shell/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { LeaveTypesClient, type LeaveType } from "./leave-types-client";
import { t } from "@/i18n";

/** Settings > Leave settings: leave types, the days each gives a year and who may take them (Admin and HR). */
export default async function LeaveSettingsPage() {
  const session = await requirePermission("settings.leave", "view");
  const supabase = await createClient();
  const companyId = session.profile.company_id!;

  const [{ data: rows }, { data: used }] = await Promise.all([
    supabase.from("leave_categories").select("id, name, days_entitled, applies_to, is_active, counts_against_balance, sort_order").eq("company_id", companyId).is("deleted_at", null).order("sort_order").order("name"),
    supabase.rpc("leave_type_records"),
  ]);
  const records = new Map(((used ?? []) as { category_id: string; records: number }[]).map((u) => [u.category_id, Number(u.records)]));
  const types: LeaveType[] = ((rows ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    days: Number(r.days_entitled),
    appliesTo: (r.applies_to as LeaveType["appliesTo"]) ?? "all",
    active: r.is_active !== false,
    annual: !!r.counts_against_balance,
    sortOrder: Number(r.sort_order) || 0,
    records: records.get(r.id as string) ?? 0,
  }));

  return (
    <>
      <PageHeader title={t("settings.leave.title")} description={t("settings.leave.description")} />
      <LeaveTypesClient
        companyId={companyId}
        types={types}
        canCreate={session.can("settings.leave", "create")}
        canEdit={session.can("settings.leave", "edit")}
        canDelete={session.can("settings.leave", "delete")}
      />
    </>
  );
}
