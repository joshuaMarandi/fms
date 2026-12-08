"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { callRpc } from "@/lib/data/records";
import { formatTzs } from "@/lib/utils";
import { t } from "@/i18n";

/**
 * The HOD verifies the list of all the transactions of a petty cash once its balance in hand is below
 * the threshold (with their saved signature).
 */
export function PettyCashHodVerify({ requestId, count, total }: { requestId: string; count: number; total: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" className="h-10 w-full" disabled={busy}>
          <ShieldCheck /> {t("admin.petty_cash.hod_verify_list")}
        </Button>
      }
      title={t("admin.petty_cash.hod_verify_title")}
      description={t("admin.petty_cash.hod_verify_confirm", { count, total: formatTzs(total) })}
      confirmLabel={t("admin.petty_cash.hod_verify_list")}
      onConfirm={async () => {
        setBusy(true);
        const res = await callRpc("verify_petty_cash_list", { p_request: requestId, p_signature: null }, ["/administration/petty-cash", `/administration/petty-cash/${requestId}`]);
        setBusy(false);
        if (!res.ok) toast.error(res.error);
        else {
          toast.success(t("admin.petty_cash.hod_verified_toast"));
          router.refresh();
        }
      }}
    />
  );
}
