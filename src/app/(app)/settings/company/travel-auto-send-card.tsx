"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { callRpc } from "@/lib/data/records";
import { t } from "@/i18n";

/** On: saving a travel record sends the pickup details to its travellers (checked by the database). */
export function TravelAutoSendCard({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = React.useState(on);
  const [busy, setBusy] = React.useState(false);

  async function change(next: boolean) {
    setBusy(true);
    setValue(next);
    const res = await callRpc("set_company_setting", { p_key: "travel_auto_send", p_value: next }, ["/settings/company"]);
    setBusy(false);
    if (!res.ok) {
      setValue(!next);
      toast.error(res.error);
      return;
    }
    toast.success(t("settings.company.saved"));
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("travel.auto_send.title")}</CardTitle>
        <CardDescription>{t("travel.auto_send.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={value} onCheckedChange={change} disabled={!canEdit || busy} />
          <span className="font-medium">{value ? t("travel.auto_send.on") : t("travel.auto_send.off")}</span>
        </label>
      </CardContent>
    </Card>
  );
}
