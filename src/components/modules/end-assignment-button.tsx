"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Flag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { callRpc } from "@/lib/data/records";
import { cn, formatNumber } from "@/lib/utils";
import { t } from "@/i18n";

/** The driver ends an assignment after its last trip: the vehicle request becomes Completed. */
export function EndAssignmentButton({ requestId, trips, className }: { requestId: string; trips: number; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  async function end() {
    if (busy) return;
    setBusy(true);
    const res = await callRpc<{ trips: number; km: number }>("driver_end_assignment", { p_request: requestId }, ["/dashboard", "/daily-use/km-log", "/daily-use/trip-requests"]);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("trip.ended", { trips: String(res.data?.trips ?? 0), km: formatNumber(Number(res.data?.km ?? 0), 0) }));
    router.refresh();
  }

  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline" size="lg" className={cn("h-12", className)} disabled={busy}>
          <Flag /> {t("trip.end_assignment")}
        </Button>
      }
      title={t("trip.end_title")}
      description={t("trip.end_confirm", { trips: String(trips) })}
      confirmLabel={t("trip.end_assignment")}
      onConfirm={end}
    />
  );
}
