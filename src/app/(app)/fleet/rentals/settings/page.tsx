import { PageHeader } from "@/components/shell/page-header";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { RentalSettingsClient, type RentalCompany, type RateCard } from "./rental-settings-client";
import { t } from "@/i18n";

/** Vehicle rentals > Settings: the companies we hire from, and their rates per vehicle type. */
export default async function Page() {
  const session = await requirePermission("fleet.rentals", "view");
  const supabase = await createClient();
  const companyId = session.profile.company_id!;

  const [{ data: companies }, { data: cards }, { data: used }] = await Promise.all([
    supabase.from("rental_companies").select("id, name, contact_person, phone, email").eq("company_id", companyId).is("deleted_at", null).order("name"),
    supabase.from("rental_rate_cards").select("*").eq("company_id", companyId).is("deleted_at", null).order("vehicle_type"),
    supabase.from("vehicle_rentals").select("rental_company_id").is("deleted_at", null).not("rental_company_id", "is", null),
  ]);
  const inUse = new Set(((used ?? []) as { rental_company_id: string }[]).map((r) => r.rental_company_id));

  return (
    <>
      <PageHeader title={t("rentals.settings.title")} description={t("rentals.settings.description")} />
      <RentalSettingsClient
        companyId={companyId}
        companies={((companies ?? []) as RentalCompany[]).map((c) => ({ ...c, inUse: inUse.has(c.id) }))}
        cards={((cards ?? []) as Record<string, unknown>[]).map((c) => {
          const out: Record<string, unknown> = { ...c };
          for (const [k, v] of Object.entries(c)) if (typeof v === "string" && /_(tzs|pct|days|factor|km)$/.test(k) && v !== "") out[k] = Number(v);
          return out as unknown as RateCard;
        })}
        canEdit={session.can("fleet.rentals", "edit")}
      />
    </>
  );
}
