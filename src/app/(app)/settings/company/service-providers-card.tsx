"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createClient } from "@/lib/supabase/client";
import { t } from "@/i18n";

export type ServiceProvider = { id: string; name: string; service_type: string; phone: string | null; email: string | null };

const TYPES = ["car_wash", "garage", "tyres", "other"] as const;

/** Service providers of the company (car wash and others): picked from a list in the forms, not typed. */
export function ServiceProvidersCard({ companyId, providers, canEdit }: { companyId: string; providers: ServiceProvider[]; canEdit: boolean }) {
  const router = useRouter();
  const [rows, setRows] = React.useState<ServiceProvider[]>(providers);
  const [busy, setBusy] = React.useState(false);
  const ro = !canEdit;
  const set = (i: number, patch: Partial<ServiceProvider>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  async function save() {
    const named = rows.filter((r) => r.name.trim());
    const seen = new Set<string>();
    for (const r of named) {
      const k = `${r.service_type}|${r.name.trim().toLowerCase()}`;
      if (seen.has(k)) {
        toast.error(t("settings.providers.duplicate", { name: r.name.trim() }));
        return;
      }
      seen.add(k);
    }
    setBusy(true);
    const supabase = createClient();
    try {
      for (const r of named) {
        const values = { name: r.name.trim(), service_type: r.service_type, phone: r.phone?.trim() || null, email: r.email?.trim() || null };
        const { error } = r.id ? await supabase.from("service_providers").update(values).eq("id", r.id) : await supabase.from("service_providers").insert({ company_id: companyId, ...values });
        if (error) throw error;
      }
      for (const p of providers.filter((x) => !rows.some((r) => r.id === x.id))) {
        const { error } = await supabase.from("service_providers").update({ deleted_at: new Date().toISOString() }).eq("id", p.id);
        if (error) throw error;
      }
      toast.success(t("settings.company.saved"));
      router.refresh();
    } catch (e) {
      toast.error((e as { message?: string }).message ?? t("common.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("settings.providers.title")}</CardTitle>
        <CardDescription>{t("settings.providers.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("settings.providers.none")}</p> : null}
        {rows.map((r, i) => (
          <div key={r.id || `new-${i}`} className="grid gap-2 sm:grid-cols-[1fr_11rem_10rem_1fr_auto] sm:items-center">
            <Input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={t("settings.providers.name")} aria-label={t("settings.providers.name")} disabled={ro} className="h-10" />
            <Select value={r.service_type} onValueChange={(v) => set(i, { service_type: v ?? "car_wash" })} disabled={ro}>
              <SelectTrigger className="h-10 w-full" aria-label={t("settings.providers.type")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((ty) => (
                  <SelectItem key={ty} value={ty}>
                    {t(`settings.providers.type.${ty}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input type="tel" value={r.phone ?? ""} onChange={(e) => set(i, { phone: e.target.value })} placeholder={t("settings.providers.phone")} aria-label={t("settings.providers.phone")} disabled={ro} className="h-10" />
            <Input type="email" value={r.email ?? ""} onChange={(e) => set(i, { email: e.target.value })} placeholder={t("settings.providers.email")} aria-label={t("settings.providers.email")} disabled={ro} className="h-10" />
            {!ro ? (
              <Button variant="ghost" size="icon" className="size-10 shrink-0 text-danger" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={t("common.remove_row")}>
                <Trash2 />
              </Button>
            ) : null}
          </div>
        ))}
        {!ro ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setRows([...rows, { id: "", name: "", service_type: "car_wash", phone: "", email: "" }])}>
              <Plus /> {t("settings.providers.add")}
            </Button>
            <Button onClick={() => void save()} disabled={busy} className="h-10">
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
