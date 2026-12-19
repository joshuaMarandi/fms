"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { callRpc } from "@/lib/data/records";
import { t } from "@/i18n";

/** Keep travel records for N days, then a daily job deletes them for good (or no cleanup). */
export function TravelRetentionCard({ days, canEdit }: { days: number | null; canEdit: boolean }) {
  const router = useRouter();
  const [on, setOn] = React.useState(days != null);
  const [value, setValue] = React.useState(days != null ? String(days) : "365");
  const n = Number(value);
  const valid = !on || (Number.isInteger(n) && n >= 1 && n <= 3650);
  const changed = on !== (days != null) || (on && n !== days);

  async function save() {
    const res = await callRpc("set_company_setting", { p_key: "travel_keep_days", p_value: on ? n : null }, ["/settings/company"]);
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
        <CardTitle className="text-base">{t("travel.retention.title")}</CardTitle>
        <CardDescription>{t("travel.retention.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={on} onCheckedChange={setOn} disabled={!canEdit} />
          <span className="font-medium">{t("travel.retention.on")}</span>
        </label>
        {on ? (
          <Field data-invalid={!valid} className="max-w-xs">
            <FieldLabel htmlFor="travel-keep-days">{t("travel.retention.keep_days")}</FieldLabel>
            <Input id="travel-keep-days" type="number" inputMode="numeric" min={1} max={3650} step={1} className="h-10" value={value} onChange={(e) => setValue(e.target.value)} disabled={!canEdit} />
            <FieldDescription>{valid ? t("travel.retention.keep_hint", { days: n }) : t("travel.retention.range")}</FieldDescription>
          </Field>
        ) : (
          <p className="text-sm text-muted-foreground">{t("travel.retention.off_hint")}</p>
        )}
        {canEdit ? (
          <ConfirmDialog
            trigger={
              <Button type="button" disabled={!changed || !valid}>
                {t("common.save")}
              </Button>
            }
            title={t("travel.retention.confirm_title")}
            description={on ? t("travel.retention.confirm_on", { days: n }) : t("travel.retention.confirm_off")}
            destructive={on}
            confirmLabel={t("common.save")}
            onConfirm={save}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
