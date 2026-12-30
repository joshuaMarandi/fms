import { PageHeader } from "@/components/shell/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { CompanyClient } from "./company-client";
import { SubscriptionCard } from "./subscription-card";
import { FuelPriceCard, type FuelPrice } from "./fuel-price-card";
import { JmpMethodCard } from "./jmp-method-card";
import { TravelRetentionCard } from "./travel-retention-card";
import { TravelAutoSendCard } from "./travel-auto-send-card";
import { PickupReminderCard } from "./pickup-reminder-card";
import { FinanceEmailsCard } from "./finance-emails-card";
import { ServiceRulesCard, type ServiceRule } from "./service-rules-card";
import { ShiftsCard, type ShiftRow } from "./shifts-card";
import { ServiceProvidersCard, type ServiceProvider } from "./service-providers-card";
import { TrainingCoursesCard } from "./training-courses-card";
import { TRAINING_COURSE_SELECT, courseFromRow } from "@/lib/training-matrix";
import { t } from "@/i18n";

export default async function CompanyPage() {
  const session = await requirePermission("settings.company", "view");
  const supabase = await createClient();
  const companyId = session.profile.company_id!;

  const [{ data: company }, { data: sites }, { data: prices }, { data: vehicles }, { data: fuelPrices }, { data: rules }, { data: shiftRows }, { data: providers }, { data: trainingRows }] = await Promise.all([
    supabase.from("companies").select("*").eq("id", companyId).maybeSingle(),
    supabase.from("sites").select("id, name, region").eq("company_id", companyId).is("deleted_at", null).order("name"),
    supabase.from("wash_prices").select("id, name, price_tzs").eq("company_id", companyId).is("deleted_at", null).order("sort_order").order("name"),
    supabase.from("vehicles").select("id, registration, make, model, target_km_per_l, vehicle_type, engine_type").is("deleted_at", null).order("registration"),
    supabase.from("fuel_prices").select("id, price_per_litre, effective_from, note, engine_type").eq("company_id", companyId).is("deleted_at", null).order("effective_from", { ascending: false }).limit(60),
    supabase.from("service_interval_rules").select("id, vehicle_type, make, model, engine_type, interval_km, interval_months, notes").eq("company_id", companyId).is("deleted_at", null).order("vehicle_type").order("make").order("model"),
    supabase.from("company_shifts").select("id, code, name, time_from, time_to, break_from, break_to, allowance_tzs, sort_order").eq("company_id", companyId).is("deleted_at", null).order("sort_order").order("time_from"),
    supabase.from("service_providers").select("id, name, service_type, phone, email").eq("company_id", companyId).is("deleted_at", null).order("service_type").order("name"),
    supabase.from("training_course_types").select(TRAINING_COURSE_SELECT).eq("company_id", companyId).is("deleted_at", null).order("sort_order").order("name"),
  ]);
  const vehicleList = (vehicles ?? []) as { id: string; make: string; model: string; vehicle_type: string | null; engine_type: string | null }[];

  return (
    <>
      <PageHeader title={t("settings.company.title")} description={t("settings.company.description")} />
      <ServiceRulesCard
        companyId={companyId}
        rules={(rules ?? []) as ServiceRule[]}
        vehicles={vehicleList}
        canEdit={session.can("fleet.maintenance_schedule", "edit") || session.can("fleet.maintenance_schedule", "create")}
        canDelete={session.can("fleet.maintenance_schedule", "delete")}
      />
      <FuelPriceCard companyId={companyId} prices={((fuelPrices ?? []) as FuelPrice[]).map((p) => ({ ...p, price_per_litre: Number(p.price_per_litre) }))} canEdit={session.can("settings.company", "edit")} />
      <JmpMethodCard method={(company as { settings?: { jmp_method?: string } } | null)?.settings?.jmp_method === "manual" ? "manual" : "automatic"} canEdit={session.can("settings.company", "edit")} />
      <ShiftsCard
        companyId={companyId}
        shifts={((shiftRows ?? []) as ShiftRow[]).map((r) => ({ ...r, allowance_tzs: r.allowance_tzs == null ? null : Number(r.allowance_tzs) }))}
        mealAllowance={(() => {
          const m = (company as { settings?: { meal_allowance?: string } } | null)?.settings?.meal_allowance;
          return m === "per_shift" || m === "none" ? m : "typed";
        })()}
        canEdit={session.can("settings.company", "edit")}
      />
      <TrainingCoursesCard companyId={companyId} courses={((trainingRows ?? []) as Record<string, unknown>[]).map(courseFromRow)} canEdit={session.can("settings.company", "edit")} />
      <ServiceProvidersCard companyId={companyId} providers={(providers ?? []) as ServiceProvider[]} canEdit={session.can("settings.company", "edit")} />
      <FinanceEmailsCard emails={((company as { settings?: { finance_emails?: unknown } } | null)?.settings?.finance_emails as string[] | undefined)?.filter((e) => typeof e === "string") ?? []} canEdit={session.can("settings.company", "edit")} />
      <PickupReminderCard
        minutes={(() => {
          const m = (company as { settings?: { pickup_reminder_minutes?: unknown } } | null)?.settings?.pickup_reminder_minutes;
          return typeof m === "number" && m >= 0 ? m : 10;
        })()}
        canEdit={session.can("settings.company", "edit")}
      />
      <TravelAutoSendCard
        on={(company as { settings?: { travel_auto_send?: unknown } } | null)?.settings?.travel_auto_send !== false}
        canEdit={session.can("settings.company", "edit")}
      />
      <TravelRetentionCard
        days={(() => {
          const d = (company as { settings?: { travel_keep_days?: unknown } } | null)?.settings?.travel_keep_days;
          return typeof d === "number" && d >= 1 ? d : null;
        })()}
        canEdit={session.can("settings.company", "edit")}
      />
      <SubscriptionCard subscription={session.subscription} vehiclesUsed={(vehicles ?? []).length} companyId={companyId} canEdit={session.can("settings.company", "edit") || session.permissions.isAdmin} />
      <CompanyClient
        company={company as Parameters<typeof CompanyClient>[0]["company"]}
        sites={(sites ?? []) as { id: string; name: string; region: string | null }[]}
        prices={((prices ?? []) as { id: string; name: string | null; price_tzs: number }[]).map((p) => ({ ...p, name: p.name ?? "", price_tzs: Number(p.price_tzs) }))}
        vehicles={(vehicles ?? []) as { id: string; registration: string; make: string; model: string; target_km_per_l: number | null }[]}
        canEdit={session.can("settings.company", "edit")}
      />
    </>
  );
}
