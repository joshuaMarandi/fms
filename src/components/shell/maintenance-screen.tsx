import { Wrench } from "lucide-react";
import type { MaintenanceState } from "@/lib/maintenance";
import { formatDate } from "@/lib/utils";
import { EndMaintenanceButton } from "./maintenance-bar";
import { t } from "@/i18n";

/** Shown instead of the whole app while maintenance mode is on (everyone but developers). */
export function MaintenanceScreen({ state }: { state: MaintenanceState }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/30 p-4">
      <div className="page-card w-full max-w-lg p-8 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-warning-bg text-warning">
          <Wrench className="size-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-xl font-semibold">{t("maintenance.title")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{state.message || t("maintenance.default_message")}</p>
        {state.ends_at ? <p className="mt-2 text-sm font-medium">{t("maintenance.back_by", { time: formatDate(state.ends_at, true) })}</p> : null}
        <p className="mt-2 text-sm text-muted-foreground">{t("maintenance.help")}</p>
        {state.is_owner ? (
          <div className="mt-6 rounded-lg border p-3 text-left text-sm">
            <p className="text-muted-foreground">{t("maintenance.owner_hint")}</p>
            <div className="mt-2">
              <EndMaintenanceButton />
            </div>
          </div>
        ) : null}
        <form action="/auth/signout" method="post" className="mt-6">
          <button type="submit" className="text-sm text-primary underline-offset-4 hover:underline">
            {t("nav.sign_out")}
          </button>
        </form>
      </div>
    </div>
  );
}
