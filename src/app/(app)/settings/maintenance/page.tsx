import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { requireSession } from "@/lib/auth/session";
import { loadMaintenance } from "@/lib/maintenance";
import { MaintenanceClient } from "./maintenance-client";
import { t } from "@/i18n";

/** Developers: put the app in maintenance mode and bring it back. */
export default async function MaintenancePage() {
  const session = await requireSession();
  const state = await loadMaintenance();
  const isOwner = session.roles.some((r) => r.is_owner);
  if (!state.is_developer && !isOwner) redirect("/no-access?resource=settings.maintenance&action=view");
  return (
    <>
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("settings.title")}
      </Link>
      <PageHeader className="mt-2" title={t("settings.maintenance.title")} description={t("settings.maintenance.description")} />
      {state.is_developer ? (
        <MaintenanceClient state={state} />
      ) : (
        // An owner who is not a developer yet: say what is missing.
        <div className="page-card flex max-w-2xl items-start gap-3 p-5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info" aria-hidden="true">
            <Info className="size-5" />
          </span>
          <div className="min-w-0 flex-1 space-y-2 text-sm">
            <p className="font-medium">{state.available ? t("maintenance.not_developer") : t("maintenance.not_installed")}</p>
            <p className="text-muted-foreground">{state.available ? t("maintenance.not_developer_hint") : t("maintenance.not_installed_hint")}</p>
            {state.available ? (
              <Button asChild size="sm" className="h-9">
                <Link href="/settings/owners">{t("settings.owners.title")}</Link>
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
