"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { callRpc } from "@/lib/data/records";
import { t } from "@/i18n";

/** Minutes before departure the driver is reminded to pick up the requester or traveller (0 = off). */
export function PickupReminderCard({ minutes, canEdit }: { minutes: number; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = React.useState(String(minutes));
  const [busy, setBusy] = React.useState(false);
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 240;

  async function save() {
    setBusy(true);
    const res = await callRpc("set_company_setting", { p_key: "pickup_reminder_minutes", p_value: n }, ["/settings/company"]);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("settings.company.saved"));
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("pickup_reminder.title")}</CardTitle>
        <CardDescription>{t("pickup_reminder.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field data-invalid={!valid} className="max-w-xs">
          <FieldLabel htmlFor="pickup-minutes">{t("pickup_reminder.minutes")}</FieldLabel>
          <Input id="pickup-minutes" type="number" inputMode="numeric" min={0} max={240} step={1} className="h-10" value={value} onChange={(e) => setValue(e.target.value)} disabled={!canEdit} />
          <FieldDescription>{!valid ? t("pickup_reminder.range") : n === 0 ? t("pickup_reminder.off") : t("pickup_reminder.hint", { minutes: n })}</FieldDescription>
        </Field>
        {canEdit ? (
          <Button type="button" onClick={save} disabled={busy || !valid || n === minutes}>
            {busy ? t("common.saving") : t("common.save")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
