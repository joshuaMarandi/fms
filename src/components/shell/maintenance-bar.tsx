"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setMaintenance } from "@/app/(app)/settings/maintenance/actions";
import { t } from "@/i18n";

/** Developers only: a reminder on every page that everyone else is locked out. */
export function MaintenanceBar() {
  return (
    <div className="no-print flex flex-wrap items-center gap-3 border-b bg-warning-bg px-4 py-2 text-sm text-warning md:px-6">
      <Wrench className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t("maintenance.bar")}</span>
      <Button asChild size="sm" variant="outline" className="h-8">
        <Link href="/settings/maintenance">{t("maintenance.manage")}</Link>
      </Button>
      <EndMaintenanceButton />
    </div>
  );
}

export function EndMaintenanceButton() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <Button
      size="sm"
      className="h-8"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await setMaintenance({ on: false });
          if (!res.ok) {
            toast.error(res.error);
            return;
          }
          toast.success(t("maintenance.turned_off"));
          router.refresh();
        })
      }
    >
      {t("maintenance.end")}
    </Button>
  );
}
