"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { formatNumber, formatTzs } from "@/lib/utils";
import { t } from "@/i18n";

export type RentalCompany = { id: string; name: string; contact_person: string | null; phone: string | null; email: string | null; inUse?: boolean };
export type RateCard = {
  id: string;
  rental_company_id: string;
  vehicle_type: string;
  cost_depreciation_tzs: number;
  cost_insurance_tzs: number;
  cost_licence_tzs: number;
  cost_maintenance_tzs: number;
  cost_tyres_tzs: number;
  cost_driver_tzs: number;
  cost_admin_tzs: number;
  cost_other_tzs: number;
  billable_days: number;
  markup_pct: number;
  rate_from: "costs" | "typed";
  daily_rate_tzs: number | null;
  standby_factor: number;
  fuel_included: boolean;
  fuel_per_day_tzs: number;
  daily_vat_pct: number;
  daily_rate_calc_tzs: number | null;
  standby_rate_tzs: number | null;
  km_method: "km_only" | "fixed_excess";
  rate_per_km_tzs: number | null;
  fixed_fee_tzs: number | null;
  included_km: number | null;
  excess_rate_tzs: number | null;
  km_vat_pct: number;
  notes: string | null;
};

const COSTS = [
  ["cost_depreciation_tzs", "rentals.cost.depreciation"],
  ["cost_insurance_tzs", "rentals.cost.insurance"],
  ["cost_licence_tzs", "rentals.cost.licence"],
  ["cost_maintenance_tzs", "rentals.cost.maintenance"],
  ["cost_tyres_tzs", "rentals.cost.tyres"],
  ["cost_driver_tzs", "rentals.cost.driver"],
  ["cost_admin_tzs", "rentals.cost.admin"],
  ["cost_other_tzs", "rentals.cost.other"],
] as const;

const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatTzs(v));
const n = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

/** The companies we hire vehicles from, and one rate card per company and vehicle type. */
export function RentalSettingsClient({ companyId, companies, cards, canEdit }: { companyId: string; companies: RentalCompany[]; cards: RateCard[]; canEdit: boolean }) {
  const router = useRouter();
  const [company, setCompany] = React.useState<RentalCompany | "new" | null>(null);
  const [card, setCard] = React.useState<RateCard | "new" | null>(null);
  const nameOf = (id: string) => companies.find((c) => c.id === id)?.name ?? "";
  const sorted = [...cards].sort((a, b) => nameOf(a.rental_company_id).localeCompare(nameOf(b.rental_company_id)) || a.vehicle_type.localeCompare(b.vehicle_type));

  async function softDelete(table: "rental_companies" | "rental_rate_cards", id: string, done: string) {
    const { error } = await createClient().from(table).update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(done);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Tags className="size-4" aria-hidden="true" /> {t("rentals.settings.cards")}
            </CardTitle>
            <CardDescription className="max-w-3xl">{t("rentals.settings.cards_description")}</CardDescription>
          </div>
          {canEdit ? (
            <Button type="button" className="h-10" onClick={() => setCard("new")} disabled={companies.length === 0}>
              <Plus /> {t("rentals.settings.add_card")}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-240 text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">{t("rentals.rental_company")}</th>
                <th className="py-2 pr-3 font-medium">{t("rentals.vehicle_type")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.daily_rate")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.standby_rate")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.fuel_per_day")}</th>
                <th className="py-2 pr-3 font-medium">{t("rentals.method")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.rate_per_km")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.fixed_fee")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.included_km")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.excess_rate")}</th>
                <th className="py-2 text-right font-medium">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{nameOf(c.rental_company_id)}</td>
                  <td className="py-2 pr-3">{c.vehicle_type}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.daily_rate_calc_tzs)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.standby_rate_tzs)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{c.fuel_included ? money(c.fuel_per_day_tzs) : t("rentals.fuel_excluded")}</td>
                  <td className="py-2 pr-3">{t(`rentals.method.${c.km_method}`)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.rate_per_km_tzs)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.fixed_fee_tzs)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{c.included_km === null ? "—" : `${formatNumber(c.included_km)} km`}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{money(c.excess_rate_tzs)}</td>
                  <td className="py-1 text-right whitespace-nowrap">
                    {canEdit ? (
                      <>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setCard(c)}>
                          <Pencil /> {t("common.edit")}
                        </Button>
                        <ConfirmDialog
                          trigger={
                            <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${c.vehicle_type}`}>
                              <Trash2 />
                            </Button>
                          }
                          title={t("rentals.settings.delete_card_title", { type: c.vehicle_type, company: nameOf(c.rental_company_id) })}
                          description={t("rentals.settings.delete_card_confirm")}
                          destructive
                          confirmLabel={t("common.delete")}
                          onConfirm={() => softDelete("rental_rate_cards", c.id, t("rentals.settings.card_deleted"))}
                        />
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
              {sorted.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-4 text-center text-muted-foreground">
                    {companies.length === 0 ? t("rentals.settings.add_company_first") : t("rentals.settings.no_cards")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="size-4" aria-hidden="true" /> {t("rentals.settings.companies_title")}
            </CardTitle>
            <CardDescription className="max-w-3xl">{t("rentals.settings.companies_description")}</CardDescription>
          </div>
          {canEdit ? (
            <Button type="button" variant="outline" className="h-10" onClick={() => setCompany("new")}>
              <Plus /> {t("rentals.settings.add_company")}
            </Button>
          ) : null}
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">{t("rentals.rental_company")}</th>
                <th className="py-2 pr-3 font-medium">{t("rentals.settings.contact_person")}</th>
                <th className="py-2 pr-3 font-medium">{t("rentals.settings.phone")}</th>
                <th className="py-2 pr-3 font-medium">{t("rentals.settings.email")}</th>
                <th className="py-2 pr-3 text-right font-medium">{t("rentals.settings.cards")}</th>
                <th className="py-2 text-right font-medium">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{c.name}</td>
                  <td className="py-2 pr-3">{c.contact_person || "—"}</td>
                  <td className="py-2 pr-3">{c.phone || "—"}</td>
                  <td className="py-2 pr-3">{c.email || "—"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{cards.filter((x) => x.rental_company_id === c.id).length}</td>
                  <td className="py-1 text-right whitespace-nowrap">
                    {canEdit ? (
                      <>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setCompany(c)}>
                          <Pencil /> {t("common.edit")}
                        </Button>
                        {!c.inUse ? (
                          <ConfirmDialog
                            trigger={
                              <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${c.name}`}>
                                <Trash2 />
                              </Button>
                            }
                            title={t("rentals.settings.delete_company_title", { name: c.name })}
                            description={t("rentals.settings.delete_company_confirm")}
                            destructive
                            confirmLabel={t("common.delete")}
                            onConfirm={() => softDelete("rental_companies", c.id, t("rentals.settings.company_deleted", { name: c.name }))}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
              {companies.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-muted-foreground">
                    {t("rentals.settings.no_companies")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
          {companies.some((c) => c.inUse) ? <p className="mt-3 text-xs text-muted-foreground">{t("rentals.settings.company_in_use_hint")}</p> : null}
        </CardContent>
      </Card>

      <CompanyDialog key={company === "new" ? "new" : (company?.id ?? "none")} company={company} companyId={companyId} companies={companies} onClose={() => setCompany(null)} />
      <CardDialog key={card === "new" ? "new" : (card?.id ?? "none")} card={card} companyId={companyId} companies={companies} cards={cards} onClose={() => setCard(null)} />
    </div>
  );
}

function CompanyDialog({ company, companyId, companies, onClose }: { company: RentalCompany | "new" | null; companyId: string; companies: RentalCompany[]; onClose: () => void }) {
  const router = useRouter();
  const c = company && company !== "new" ? company : null;
  const [v, setV] = React.useState({ name: c?.name ?? "", contact_person: c?.contact_person ?? "", phone: c?.phone ?? "", email: c?.email ?? "" });
  const [busy, setBusy] = React.useState(false);
  if (!company) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const name = v.name.trim();
    if (!name) {
      toast.error(t("rentals.settings.need_company_name"));
      return;
    }
    if (companies.some((x) => x.id !== c?.id && x.name.trim().toLowerCase() === name.toLowerCase())) {
      toast.error(t("rentals.settings.company_taken", { name }));
      return;
    }
    setBusy(true);
    const values = { name, contact_person: v.contact_person.trim() || null, phone: v.phone.trim() || null, email: v.email.trim() || null };
    const supabase = createClient();
    const { error } = c ? await supabase.from("rental_companies").update(values).eq("id", c.id) : await supabase.from("rental_companies").insert({ ...values, company_id: companyId });
    setBusy(false);
    if (error) {
      toast.error(error.code === "23505" ? t("rentals.settings.company_taken", { name }) : error.message);
      return;
    }
    toast.success(t("rentals.settings.saved"));
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{c ? t("rentals.settings.edit_company") : t("rentals.settings.add_company")}</DialogTitle>
          <DialogDescription>{t("rentals.settings.company_dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <Field>
            <FieldLabel htmlFor="rc-name">{t("rentals.rental_company")}</FieldLabel>
            <Input id="rc-name" required className="h-10" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="rc-contact">{t("rentals.settings.contact_person")}</FieldLabel>
              <Input id="rc-contact" className="h-10" value={v.contact_person} onChange={(e) => setV({ ...v, contact_person: e.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="rc-phone">{t("rentals.settings.phone")}</FieldLabel>
              <Input id="rc-phone" type="tel" className="h-10" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} />
            </Field>
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="rc-email">{t("rentals.settings.email")}</FieldLabel>
              <Input id="rc-email" type="email" className="h-10" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type CardForm = Record<string, string | boolean>;

function CardDialog({ card, companyId, companies, cards, onClose }: { card: RateCard | "new" | null; companyId: string; companies: RentalCompany[]; cards: RateCard[]; onClose: () => void }) {
  const router = useRouter();
  const c = card && card !== "new" ? card : null;
  const s = (x: number | null | undefined, d = "") => (x === null || x === undefined ? d : String(x));
  const [v, setV] = React.useState<CardForm>(() => ({
    rental_company_id: c?.rental_company_id ?? (companies.length === 1 ? companies[0]!.id : ""),
    vehicle_type: c?.vehicle_type ?? "",
    ...Object.fromEntries(COSTS.map(([k]) => [k, s(c?.[k], "0")])),
    billable_days: s(c?.billable_days, "22"),
    markup_pct: s(c?.markup_pct, "20"),
    rate_from: c?.rate_from ?? "costs",
    daily_rate_tzs: s(c?.daily_rate_tzs),
    standby_factor: s(c?.standby_factor, "0.5"),
    fuel_included: c?.fuel_included ?? false,
    fuel_per_day_tzs: s(c?.fuel_per_day_tzs, "0"),
    daily_vat_pct: s(c?.daily_vat_pct, "0"),
    km_method: c?.km_method ?? "km_only",
    rate_per_km_tzs: s(c?.rate_per_km_tzs),
    fixed_fee_tzs: s(c?.fixed_fee_tzs),
    included_km: s(c?.included_km),
    excess_rate_tzs: s(c?.excess_rate_tzs),
    km_vat_pct: s(c?.km_vat_pct, "0"),
    notes: c?.notes ?? "",
  }));
  const [busy, setBusy] = React.useState(false);
  if (!card) return null;

  const set = (k: string, x: string | boolean) => setV((p) => ({ ...p, [k]: x }));
  const num = (k: string) => n(String(v[k] ?? ""));
  // The daily calculator, as the workbook works it out.
  const monthly = COSTS.reduce((sum, [k]) => sum + (num(k) ?? 0), 0);
  const days = num("billable_days") ?? 0;
  const dailyCost = days > 0 ? monthly / days : null;
  const dailyRate = v.rate_from === "typed" ? num("daily_rate_tzs") : dailyCost === null ? null : dailyCost * (1 + (num("markup_pct") ?? 0) / 100);
  const standbyRate = dailyRate === null ? null : dailyRate * (num("standby_factor") ?? 0);
  const types = [...new Set(cards.map((x) => x.vehicle_type))].sort();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const type = String(v.vehicle_type).trim();
    if (!v.rental_company_id || !type) {
      toast.error(t("rentals.settings.need_company_type"));
      return;
    }
    if (cards.some((x) => x.id !== c?.id && x.rental_company_id === v.rental_company_id && x.vehicle_type.trim().toLowerCase() === type.toLowerCase())) {
      toast.error(t("rentals.settings.card_taken", { type }));
      return;
    }
    if (!(days > 0)) {
      toast.error(t("rentals.settings.need_billable_days"));
      return;
    }
    if (v.rate_from === "typed" && num("daily_rate_tzs") === null) {
      toast.error(t("rentals.settings.need_daily_rate"));
      return;
    }
    setBusy(true);
    const values = {
      rental_company_id: v.rental_company_id,
      vehicle_type: type,
      ...Object.fromEntries(COSTS.map(([k]) => [k, num(k) ?? 0])),
      billable_days: days,
      markup_pct: num("markup_pct") ?? 0,
      rate_from: v.rate_from,
      daily_rate_tzs: num("daily_rate_tzs"),
      standby_factor: Math.min(1, Math.max(0, num("standby_factor") ?? 0.5)),
      fuel_included: !!v.fuel_included,
      fuel_per_day_tzs: num("fuel_per_day_tzs") ?? 0,
      daily_vat_pct: num("daily_vat_pct") ?? 0,
      km_method: v.km_method,
      rate_per_km_tzs: num("rate_per_km_tzs"),
      fixed_fee_tzs: num("fixed_fee_tzs"),
      included_km: num("included_km"),
      excess_rate_tzs: num("excess_rate_tzs"),
      km_vat_pct: num("km_vat_pct") ?? 0,
      notes: String(v.notes).trim() || null,
    };
    const supabase = createClient();
    const { error } = c ? await supabase.from("rental_rate_cards").update(values).eq("id", c.id) : await supabase.from("rental_rate_cards").insert({ ...values, company_id: companyId });
    setBusy(false);
    if (error) {
      toast.error(error.code === "23505" ? t("rentals.settings.card_taken", { type }) : error.message);
      return;
    }
    toast.success(t("rentals.settings.saved"));
    onClose();
    router.refresh();
  }

  const numberField = (k: string, label: string, opts: { unit?: string; step?: number; hint?: string; max?: number } = {}) => (
    <Field key={k}>
      <FieldLabel htmlFor={`card-${k}`}>{t(label)}</FieldLabel>
      <div className="relative">
        <Input id={`card-${k}`} className={opts.unit ? "h-10 pr-14" : "h-10"} type="number" inputMode="decimal" min={0} max={opts.max} step={opts.step ?? "any"} value={String(v[k] ?? "")} onChange={(e) => set(k, e.target.value)} />
        {opts.unit ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">{opts.unit}</span> : null}
      </div>
      {opts.hint ? <FieldDescription>{t(opts.hint)}</FieldDescription> : null}
    </Field>
  );
  const figure = (label: string, value: string) => (
    <div className="rounded-lg border bg-muted/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">{t(label)}</p>
      <p className="font-medium tabular-nums">{value}</p>
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{c ? t("rentals.settings.edit_card") : t("rentals.settings.add_card")}</DialogTitle>
          <DialogDescription>{t("rentals.settings.card_dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="card-company">{t("rentals.rental_company")}</FieldLabel>
              <Select value={String(v.rental_company_id)} onValueChange={(x) => set("rental_company_id", String(x))}>
                <SelectTrigger id="card-company" className="h-10 w-full">
                  <SelectValue placeholder={t("common.select_placeholder")} />
                </SelectTrigger>
                <SelectContent>
                  {companies.map((x) => (
                    <SelectItem key={x.id} value={x.id}>
                      {x.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="card-type">{t("rentals.vehicle_type")}</FieldLabel>
              <Input id="card-type" required className="h-10" list="card-types" placeholder="4WD Pickup" value={String(v.vehicle_type)} onChange={(e) => set("vehicle_type", e.target.value)} />
              <datalist id="card-types">
                {types.map((x) => (
                  <option key={x} value={x} />
                ))}
              </datalist>
              <FieldDescription>{t("rentals.settings.vehicle_type_hint")}</FieldDescription>
            </Field>
          </div>

          <section className="space-y-4">
            <h3 className="text-sm font-semibold">{t("rentals.settings.daily_section")}</h3>
            <Field>
              <FieldLabel htmlFor="card-rate-from">{t("rentals.rate_from")}</FieldLabel>
              <Select value={String(v.rate_from)} onValueChange={(x) => set("rate_from", String(x))}>
                <SelectTrigger id="card-rate-from" className="h-10 w-full sm:w-96">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="costs">{t("rentals.rate_from.costs")}</SelectItem>
                  <SelectItem value="typed">{t("rentals.rate_from.typed")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {v.rate_from === "typed" ? (
              <div className="grid gap-4 sm:grid-cols-3">{numberField("daily_rate_tzs", "rentals.daily_rate", { unit: "TZS" })}</div>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-4">{COSTS.map(([k, label]) => numberField(k, label, { unit: "TZS" }))}</div>
                <div className="grid gap-4 sm:grid-cols-3">
                  {numberField("billable_days", "rentals.billable_days", { step: 0.5, hint: "rentals.billable_days_hint" })}
                  {numberField("markup_pct", "rentals.markup_pct", { unit: "%", step: 0.1, hint: "rentals.markup_hint" })}
                </div>
              </>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              {numberField("standby_factor", "rentals.standby_factor", { step: 0.05, max: 1, hint: "rentals.standby_factor_hint" })}
              {numberField("daily_vat_pct", "rentals.vat_pct", { unit: "%", step: 0.1, max: 100 })}
            </div>
            <div className="grid items-end gap-4 sm:grid-cols-3">
              <Field orientation="horizontal" className="rounded-lg border px-3 py-2">
                <FieldLabel htmlFor="card-fuel" className="flex-1">
                  {t("rentals.fuel_included")}
                  <span className="block text-xs font-normal text-muted-foreground">{t("rentals.fuel_included_hint")}</span>
                </FieldLabel>
                <Switch id="card-fuel" checked={!!v.fuel_included} onCheckedChange={(x) => set("fuel_included", x)} />
              </Field>
              {v.fuel_included ? numberField("fuel_per_day_tzs", "rentals.fuel_per_day", { unit: "TZS" }) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              {v.rate_from === "costs" ? figure("rentals.monthly_cost", formatTzs(monthly)) : null}
              {v.rate_from === "costs" ? figure("rentals.daily_cost", dailyCost === null ? "—" : formatTzs(Math.round(dailyCost * 100) / 100)) : null}
              {figure("rentals.daily_rate_used", dailyRate === null ? "—" : formatTzs(Math.round(dailyRate * 100) / 100))}
              {figure("rentals.standby_rate", standbyRate === null ? "—" : formatTzs(Math.round(standbyRate * 100) / 100))}
            </div>
          </section>

          <section className="space-y-4">
            <h3 className="text-sm font-semibold">{t("rentals.settings.km_section")}</h3>
            <Field>
              <FieldLabel htmlFor="card-km-method">{t("rentals.settings.km_method")}</FieldLabel>
              <Select value={String(v.km_method)} onValueChange={(x) => set("km_method", String(x))}>
                <SelectTrigger id="card-km-method" className="h-10 w-full sm:w-96">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="km_only">{t("rentals.method.km_only")}</SelectItem>
                  <SelectItem value="fixed_excess">{t("rentals.method.fixed_excess")}</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>{t("rentals.settings.km_method_hint")}</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-4">
              {numberField("rate_per_km_tzs", "rentals.rate_per_km", { unit: "TZS", hint: "rentals.method.km_only" })}
              {numberField("fixed_fee_tzs", "rentals.fixed_fee", { unit: "TZS", hint: "rentals.method.fixed_excess" })}
              {numberField("included_km", "rentals.included_km", { unit: "km", hint: "rentals.method.fixed_excess" })}
              {numberField("excess_rate_tzs", "rentals.excess_rate", { unit: "TZS", hint: "rentals.method.fixed_excess" })}
            </div>
            <div className="grid gap-4 sm:grid-cols-4">{numberField("km_vat_pct", "rentals.vat_pct", { unit: "%", step: 0.1, max: 100 })}</div>
          </section>

          <Field>
            <FieldLabel htmlFor="card-notes">{t("common.notes")}</FieldLabel>
            <Textarea id="card-notes" value={String(v.notes)} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
