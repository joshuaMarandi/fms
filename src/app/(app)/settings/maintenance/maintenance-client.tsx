"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import type { MaintenanceState } from "@/lib/maintenance";
import { formatDate } from "@/lib/utils";
import { setMaintenance } from "./actions";
import { t } from "@/i18n";

/** The time typed (East Africa Time) as a moment the database understands. */
function eatToIso(local: string) {
  return local ? `${local}:00+03:00` : null;
}

export function MaintenanceClient({ state }: { state: MaintenanceState }) {
  const router = useRouter();
  const [message, setMessage] = React.useState(state.message ?? "");
  const [endsAt, setEndsAt] = React.useState("");
  const [pending, start] = React.useTransition();

  function save(on: boolean) {
    start(async () => {
      const res = await setMaintenance({ on, message, endsAt: eatToIso(endsAt) });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(on ? t("maintenance.turned_on") : t("maintenance.turned_off"));
      router.refresh();
    });
  }

  return (
    <div className="page-card max-w-2xl space-y-5 p-5">
      <div className="flex items-start gap-3">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${state.on ? "bg-warning-bg text-warning" : "bg-success-bg text-success"}`} aria-hidden="true">
          <Wrench className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{state.on ? t("maintenance.status_on") : t("maintenance.status_off")}</p>
          <p className="text-sm text-muted-foreground">
            {state.on
              ? t("maintenance.since", { time: formatDate(state.started_at, true), name: state.started_by ?? "" })
              : t("maintenance.off_hint")}
          </p>
          {state.on && state.ends_at ? <p className="text-sm text-muted-foreground">{t("maintenance.back_by", { time: formatDate(state.ends_at, true) })}</p> : null}
        </div>
      </div>

      <Field>
        <FieldLabel htmlFor="mt-message">{t("maintenance.message")}</FieldLabel>
        <Textarea id="mt-message" rows={3} value={message} placeholder={t("maintenance.default_message")} onChange={(e) => setMessage(e.target.value)} />
        <FieldDescription>{t("maintenance.message_hint")}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor="mt-ends">{t("maintenance.ends_at")}</FieldLabel>
        <Input id="mt-ends" type="datetime-local" className="h-10 w-full sm:w-64" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        <FieldDescription>{t("maintenance.ends_hint")}</FieldDescription>
      </Field>

      <div className="flex flex-wrap justify-end gap-2">
        {state.on ? (
          <>
            <Button variant="outline" disabled={pending} onClick={() => save(true)}>
              {t("maintenance.update")}
            </Button>
            <Button disabled={pending} onClick={() => save(false)}>
              {t("maintenance.end")}
            </Button>
          </>
        ) : (
          <ConfirmDialog
            trigger={<Button disabled={pending}>{t("maintenance.start")}</Button>}
            title={t("maintenance.start_title")}
            description={t("maintenance.start_confirm")}
            confirmLabel={t("maintenance.start")}
            destructive
            onConfirm={() => save(true)}
          />
        )}
      </div>
    </div>
  );
}
