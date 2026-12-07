import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shell/page-header";
import { requireSession } from "@/lib/auth/session";
import { loadMaintenance } from "@/lib/maintenance";
import { MaintenanceClient } from "./maintenance-client";
import { t } from "@/i18n";

/** Developers: put the app in maintenance mode and bring it back. */
export default async function MaintenancePage() {
  await requireSession();
  const state = await loadMaintenance();
  if (!state.is_developer) redirect("/no-access?resource=settings.maintenance&action=view");
  return (
    <>
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("settings.title")}
      </Link>
      <PageHeader className="mt-2" title={t("settings.maintenance.title")} description={t("settings.maintenance.description")} />
      <MaintenanceClient state={state} />
    </>
  );
}
