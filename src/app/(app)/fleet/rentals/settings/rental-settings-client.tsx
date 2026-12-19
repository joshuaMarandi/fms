"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Building2, Calculator, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { kmCostRate, rentalCharges } from "@/lib/rentals";
import { cn, formatNumber, formatTzs } from "@/lib/utils";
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
  km_cost_depreciation_tzs?: number;
  km_cost_insurance_tzs?: number;
  km_cost_maintenance_tzs?: number;
  km_cost_tyres_tzs?: number;
  km_cost_admin_tzs?: number;
  km_cost_fuel_tzs?: number;
  km_cost_driver_tzs?: number;
  km_cost_other_tzs?: number;
  km_expected_km?: number;
  km_markup_pct?: number;
  km_rate_from?: "typed" | "costs";
  notes: string | null;
};

/** How a rental is charged: the rate card list shows the rates of the one chosen. */
type ChargedBy = "daily" | "km_only" | "fixed_excess";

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

/** The KM cost rate builder's items, in the workbook's order (Cost Rate Builder, rows 4 to 11). */
const KM_COSTS = [
  ["km_cost_depreciation_tzs", "rentals.cost.depreciation", "rentals.km_cost.depreciation_hint"],
  ["km_cost_insurance_tzs", "rentals.cost.insurance", "rentals.km_cost.insurance_hint"],
  ["km_cost_maintenance_tzs", "rentals.cost.maintenance", "rentals.km_cost.maintenance_hint"],
  ["km_cost_tyres_tzs", "rentals.cost.tyres", "rentals.km_cost.tyres_hint"],
  ["km_cost_admin_tzs", "rentals.km_cost.licence_admin", "rentals.km_cost.licence_admin_hint"],
  ["km_cost_fuel_tzs", "rentals.km_cost.fuel", "rentals.km_cost.fuel_hint"],
  ["km_cost_driver_tzs", "rentals.cost.driver", "rentals.km_cost.driver_hint"],
  ["km_cost_other_tzs", "rentals.cost.other", "rentals.km_cost.other_hint"],
] as const;

const money = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatTzs(v));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${formatNumber(v, 2)} %`);
const n = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));
const ALL = "all";

/** Rate cards (one per rental company and vehicle type), with filters; the rental companies in a dialog. */
export function RentalSettingsClient({ companyId, companies, cards, canEdit }: { companyId: string; companies: RentalCompany[]; cards: RateCard[]; canEdit: boolean }) {
  const router = useRouter();
  const [card, setCard] = React.useState<RateCard | "new" | null>(null);
  const [showCompanies, setShowCompanies] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [companyFilter, setCompanyFilter] = React.useState<string>(ALL);
  const [chargedBy, setChargedBy] = React.useState<ChargedBy>("daily");
  const nameOf = (id: string) => companies.find((c) => c.id === id)?.name ?? "";

  const q = search.trim().toLowerCase();
  const rows = [...cards]
    .filter((c) => companyFilter === ALL || c.rental_company_id === companyFilter)
    .filter((c) => !q || c.vehicle_type.toLowerCase().includes(q) || nameOf(c.rental_company_id).toLowerCase().includes(q))
    .sort((a, b) => nameOf(a.rental_company_id).localeCompare(nameOf(b.rental_company_id)) || a.vehicle_type.localeCompare(b.vehicle_type));

  async function deleteCard(id: string) {
    const { error } = await createClient().from("rental_rate_cards").update({ deleted_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("rentals.settings.card_deleted"));
    router.refresh();
  }

  // The rates of the way of charging chosen.
  const columns: { label: string; right?: boolean; cell: (c: RateCard) => React.ReactNode }[] =
    chargedBy === "daily"
      ? [
          { label: "rentals.daily_rate", right: true, cell: (c) => money(c.daily_rate_calc_tzs) },
          { label: "rentals.standby_rate", right: true, cell: (c) => money(c.standby_rate_tzs) },
          { label: "rentals.fuel_per_day", right: true, cell: (c) => (c.fuel_included ? money(c.fuel_per_day_tzs) : t("rentals.fuel_excluded")) },
          { label: "rentals.vat_pct", right: true, cell: (c) => pct(c.daily_vat_pct) },
        ]
      : chargedBy === "km_only"
        ? [
            { label: "rentals.rate_per_km", right: true, cell: (c) => money(c.rate_per_km_tzs) },
            { label: "rentals.vat_pct", right: true, cell: (c) => pct(c.km_vat_pct) },
          ]
        : [
            { label: "rentals.fixed_fee", right: true, cell: (c) => money(c.fixed_fee_tzs) },
            { label: "rentals.included_km", right: true, cell: (c) => (c.included_km === null ? "—" : `${formatNumber(c.included_km)} km`) },
            { label: "rentals.excess_rate", right: true, cell: (c) => money(c.excess_rate_tzs) },
            { label: "rentals.vat_pct", right: true, cell: (c) => pct(c.km_vat_pct) },
          ];

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">{t("rentals.settings.cards")}</CardTitle>
            <CardDescription className="max-w-3xl">{t("rentals.settings.cards_description")}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" className="h-10" onClick={() => setShowCompanies(true)}>
              <Building2 /> {t("rentals.settings.companies_title")} ({companies.length})
            </Button>
            {canEdit ? (
              <Button type="button" className="h-10" onClick={() => setCard("new")} disabled={companies.length === 0}>
                <Plus /> {t("rentals.settings.add_card")}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Filters */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_16rem_14rem]">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("rentals.settings.search")} className="h-10 pl-9" aria-label={t("rentals.settings.search")} />
            </div>
            <Select value={companyFilter} onValueChange={setCompanyFilter}>
              <SelectTrigger className="h-10 w-full" aria-label={t("rentals.rental_company")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("rentals.settings.all_companies")}</SelectItem>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={chargedBy} onValueChange={(x) => setChargedBy(x as ChargedBy)}>
              <SelectTrigger className="h-10 w-full" aria-label={t("rentals.settings.charged_by")}>
                <span className="text-muted-foreground">{t("rentals.settings.charged_by")}:</span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">{t("rentals.method.daily")}</SelectItem>
                <SelectItem value="km_only">{t("rentals.method.km_only")}</SelectItem>
                <SelectItem value="fixed_excess">{t("rentals.method.fixed_excess")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">{t(`rentals.method.${chargedBy}_hint`)}</p>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-160 text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-3 py-2.5 font-medium">{t("rentals.rental_company")}</th>
                  <th className="px-3 py-2.5 font-medium">{t("rentals.vehicle_type")}</th>
                  {columns.map((col) => (
                    <th key={col.label} className={`px-3 py-2.5 font-medium ${col.right ? "text-right" : ""}`}>
                      {t(col.label)}
                    </th>
                  ))}
                  {canEdit ? <th className="px-3 py-2.5 text-right font-medium">{t("common.actions")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-3 py-2.5 font-medium">{nameOf(c.rental_company_id)}</td>
                    <td className="px-3 py-2.5">{c.vehicle_type}</td>
                    {columns.map((col) => (
                      <td key={col.label} className={`px-3 py-2.5 tabular-nums ${col.right ? "text-right" : ""}`}>
                        {col.cell(c)}
                      </td>
                    ))}
                    {canEdit ? (
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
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
                          onConfirm={() => deleteCard(c.id)}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length + 3} className="px-3 py-6 text-center text-muted-foreground">
                      {companies.length === 0 ? t("rentals.settings.add_company_first") : cards.length === 0 ? t("rentals.settings.no_cards") : t("rentals.settings.no_match")}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <CompaniesDialog open={showCompanies} onClose={() => setShowCompanies(false)} companyId={companyId} companies={companies} cards={cards} canEdit={canEdit} />
      <CardDialog key={card === "new" ? "new" : (card?.id ?? "none")} card={card} companyId={companyId} companies={companies} cards={cards} onClose={() => setCard(null)} />
    </div>
  );
}

/** The companies we hire from: listed, added, changed and deleted here (not on the page). */
function CompaniesDialog({ open, onClose, companyId, companies, cards, canEdit }: { open: boolean; onClose: () => void; companyId: string; companies: RentalCompany[]; cards: RateCard[]; canEdit: boolean }) {
  const router = useRouter();
  const [company, setCompany] = React.useState<RentalCompany | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const shown = needle ? companies.filter((c) => [c.name, c.contact_person, c.phone, c.email].some((x) => (x ?? "").toLowerCase().includes(needle))) : companies;

  async function remove(c: RentalCompany) {
    const { error } = await createClient().from("rental_companies").update({ deleted_at: new Date().toISOString() }).eq("id", c.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("rentals.settings.company_deleted", { name: c.name }));
    router.refresh();
  }

  return (
    <>
      <Dialog open={open && !company} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="flex max-h-[90vh] w-[calc(100%-1.5rem)] flex-col gap-0 p-0 sm:max-w-5xl">
          <DialogHeader className="border-b px-6 pt-6 pb-4">
            <DialogTitle>{t("rentals.settings.companies_title")}</DialogTitle>
            <DialogDescription>{t("rentals.settings.companies_description")}</DialogDescription>
          </DialogHeader>
          <div className="border-b bg-muted/30 px-6 py-3">
            <div className="relative max-w-md">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("rentals.settings.search_companies")} className="h-10 pl-9" aria-label={t("rentals.settings.search_companies")} />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-140 text-sm">
                <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="px-3 py-2.5 font-medium">{t("rentals.rental_company")}</th>
                    <th className="px-3 py-2.5 font-medium">{t("rentals.settings.contact_person")}</th>
                    <th className="px-3 py-2.5 font-medium">{t("rentals.settings.phone")}</th>
                    <th className="px-3 py-2.5 text-right font-medium">{t("rentals.settings.cards")}</th>
                    {canEdit ? <th className="px-3 py-2.5 text-right font-medium">{t("common.actions")}</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="px-3 py-2.5 font-medium">
                        {c.name}
                        {c.email ? <span className="block text-xs font-normal text-muted-foreground">{c.email}</span> : null}
                      </td>
                      <td className="px-3 py-2.5">{c.contact_person || "—"}</td>
                      <td className="px-3 py-2.5">{c.phone || "—"}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{cards.filter((x) => x.rental_company_id === c.id).length}</td>
                      {canEdit ? (
                        <td className="px-2 py-1.5 text-right whitespace-nowrap">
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
                              onConfirm={() => remove(c)}
                            />
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  {companies.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                        {t("rentals.settings.no_companies")}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {companies.some((c) => c.inUse) ? <p className="mt-3 text-xs text-muted-foreground">{t("rentals.settings.company_in_use_hint")}</p> : null}
          </div>
          <DialogFooter className="border-t px-6 py-4">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.close")}
            </Button>
            {canEdit ? (
              <Button type="button" onClick={() => setCompany("new")}>
                <Plus /> {t("rentals.settings.add_company")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CompanyDialog key={company === "new" ? "new" : (company?.id ?? "none")} company={company} companyId={companyId} companies={companies} onClose={() => setCompany(null)} />
    </>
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
      <DialogContent className="sm:max-w-lg">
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

/** A figure worked out from the inputs (updates as they change). */
function Figure({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? "rounded-lg border border-primary/40 bg-primary/5 px-3 py-2" : "rounded-lg border bg-muted/40 px-3 py-2"}>
      <p className="text-xs text-muted-foreground">{t(label)}</p>
      <p className={strong ? "text-base font-semibold tabular-nums" : "font-medium tabular-nums"}>{value}</p>
    </div>
  );
}

/** One part of a calculator (as the workbooks separate them), numbered, with a line under it. */
function Block({ n, title, hint, last = false, children }: { n: number; title: string; hint?: string; last?: boolean; children: React.ReactNode }) {
  return (
    <section className={last ? "space-y-4 pt-5" : "space-y-4 border-b py-5 first:pt-0"}>
      <div className="flex items-start gap-3">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden="true">
          {n}
        </span>
        <div>
          <h3 className="text-sm font-semibold">{t(title)}</h3>
          {hint ? <p className="text-xs text-muted-foreground">{t(hint)}</p> : null}
        </div>
      </div>
      <div className="space-y-4 sm:pl-9">{children}</div>
    </section>
  );
}

/** The total of a list of amounts, on its own line. */
function TotalLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg border-t-2 border-foreground/20 bg-muted/40 px-3 py-2 text-sm">
      <span className="font-semibold">{t(label)}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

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
    rate_per_km_tzs: s(c?.rate_per_km_tzs),
    fixed_fee_tzs: s(c?.fixed_fee_tzs),
    included_km: s(c?.included_km),
    excess_rate_tzs: s(c?.excess_rate_tzs),
    km_vat_pct: s(c?.km_vat_pct, "0"),
    ...Object.fromEntries(KM_COSTS.map(([k]) => [k, s(c?.[k], "0")])),
    km_expected_km: s(c?.km_expected_km, "3000"),
    km_markup_pct: s(c?.km_markup_pct, "20"),
    km_rate_from: c?.km_rate_from ?? "typed",
    notes: c?.notes ?? "",
  }));
  // A booking to check the rates on (not saved): days for the daily rates, km for the KM rates.
  const [check, setCheck] = React.useState({ rental_days: "15", standby_days: "0", other: "0", opening_km: "45000", closing_km: "48500" });
  // The KM option being set: KM only and Fixed + Excess each keep their own rates.
  const [kmView, setKmView] = React.useState<"km_only" | "fixed_excess">(c?.km_method === "fixed_excess" ? "fixed_excess" : "km_only");
  const [busy, setBusy] = React.useState(false);
  if (!card) return null;

  const set = (k: string, x: string | boolean) => setV((p) => ({ ...p, [k]: x }));
  const num = (k: string) => n(String(v[k] ?? ""));
  const chk = (k: keyof typeof check) => n(check[k]) ?? 0;
  const costs = Object.fromEntries(COSTS.map(([k]) => [k, num(k) ?? 0]));

  // The calculators: the same arithmetic as the Excel workbooks (src/lib/rentals.ts), worked out on every change.
  const daily = rentalCharges({
    method: "daily",
    ...costs,
    billable_days: num("billable_days"),
    markup_pct: num("markup_pct"),
    rate_from: v.rate_from,
    daily_rate_tzs: num("daily_rate_tzs"),
    standby_factor: num("standby_factor"),
    fuel_included: !!v.fuel_included,
    fuel_per_day_tzs: num("fuel_per_day_tzs"),
    vat_pct: num("daily_vat_pct"),
    rental_days: chk("rental_days"),
    standby_days: chk("standby_days"),
    other_charges_tzs: chk("other"),
  });
  const kmCosts = Object.fromEntries(KM_COSTS.map(([k]) => [k, num(k) ?? 0]));
  const builder = kmCostRate({ ...kmCosts, km_expected_km: num("km_expected_km"), km_markup_pct: num("km_markup_pct") });
  const kmRate = v.km_rate_from === "costs" ? builder.ratePerKm : num("rate_per_km_tzs");
  const km = { opening_km: n(check.opening_km), closing_km: n(check.closing_km), vat_pct: num("km_vat_pct"), other_charges_tzs: 0 };
  const kmRunBad = n(check.opening_km) !== null && n(check.closing_km) !== null && (n(check.closing_km) ?? 0) < (n(check.opening_km) ?? 0);
  const kmOnly = rentalCharges({ method: "km_only", ...km, rate_per_km_tzs: kmRate });
  const excess = rentalCharges({ method: "fixed_excess", ...km, fixed_fee_tzs: num("fixed_fee_tzs"), included_km: num("included_km"), excess_rate_tzs: num("excess_rate_tzs") });
  const types = [...new Set(cards.map((x) => x.vehicle_type))].sort();
  const days = num("billable_days") ?? 0;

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
      ...costs,
      billable_days: days,
      markup_pct: num("markup_pct") ?? 0,
      rate_from: v.rate_from,
      daily_rate_tzs: num("daily_rate_tzs"),
      standby_factor: Math.min(1, Math.max(0, num("standby_factor") ?? 0.5)),
      fuel_included: !!v.fuel_included,
      fuel_per_day_tzs: num("fuel_per_day_tzs") ?? 0,
      daily_vat_pct: num("daily_vat_pct") ?? 0,
      // KM only and Excess are separate: each keeps its own rates; the rental chooses which one applies.
      km_method: kmView,
      rate_per_km_tzs: kmRate,
      ...kmCosts,
      km_expected_km: num("km_expected_km") ?? 0,
      km_markup_pct: num("km_markup_pct") ?? 0,
      km_rate_from: v.km_rate_from,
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

  const numberInput = (id: string, value: string, onChange: (x: string) => void, opts: { unit?: string; step?: number; max?: number; label?: string } = {}) => (
    <div className="relative">
      <Input
        id={id}
        className={opts.unit ? "h-10 pr-12 tabular-nums" : "h-10 tabular-nums"}
        type="number"
        inputMode="decimal"
        min={0}
        max={opts.max}
        step={opts.step ?? "any"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={opts.label}
      />
      {opts.unit ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">{opts.unit}</span> : null}
    </div>
  );
  const numberField = (k: string, label: string, opts: { unit?: string; step?: number; hint?: string; max?: number } = {}) => (
    <Field key={k}>
      <FieldLabel htmlFor={`card-${k}`}>{t(label)}</FieldLabel>
      {numberInput(`card-${k}`, String(v[k] ?? ""), (x) => set(k, x), opts)}
      {opts.hint ? <FieldDescription>{t(opts.hint)}</FieldDescription> : null}
    </Field>
  );
  const checkField = (k: keyof typeof check, label: string, unit?: string) => (
    <Field>
      <FieldLabel htmlFor={`check-${k}`}>{t(label)}</FieldLabel>
      {numberInput(`check-${k}`, check[k], (x) => setCheck((p) => ({ ...p, [k]: x })), { unit, step: k === "opening_km" || k === "closing_km" ? 1 : 0.5 })}
    </Field>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] w-[calc(100%-1.5rem)] flex-col gap-0 p-0 sm:max-w-6xl">
        <DialogHeader className="border-b px-5 pt-5 pb-4 sm:px-6">
          <DialogTitle>{c ? t("rentals.settings.edit_card") : t("rentals.settings.add_card")}</DialogTitle>
          <DialogDescription>{t("rentals.settings.card_dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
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

            {/* Two calculators, each in its own tab, each split like the workbooks: what goes in, then what comes out. */}
            <Tabs defaultValue={c && c.rate_per_km_tzs !== null && c.daily_rate_calc_tzs === null ? "km" : "daily"} className="gap-4">
              <TabsList className="w-full sm:w-auto">
                <TabsTrigger value="daily" className="flex-1 sm:flex-none">
                  <Calculator aria-hidden="true" /> {t("rentals.settings.daily_section")}
                </TabsTrigger>
                <TabsTrigger value="km" className="flex-1 sm:flex-none">
                  <Calculator aria-hidden="true" /> {t("rentals.settings.km_section")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="daily" className="space-y-0">
                <Block n={1} title="rentals.block.monthly_cost" hint="rentals.block.monthly_cost_hint">
                  <Field>
                    <FieldLabel htmlFor="card-rate-from">{t("rentals.rate_from")}</FieldLabel>
                    <Select value={String(v.rate_from)} onValueChange={(x) => set("rate_from", String(x))}>
                      <SelectTrigger id="card-rate-from" className="h-10 w-full sm:max-w-md">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="costs">{t("rentals.rate_from.costs")}</SelectItem>
                        <SelectItem value="typed">{t("rentals.rate_from.typed")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  {v.rate_from === "typed" ? (
                    <div className="grid gap-4 sm:grid-cols-2">{numberField("daily_rate_tzs", "rentals.daily_rate", { unit: "TZS" })}</div>
                  ) : (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{COSTS.map(([k, label]) => numberField(k, label, { unit: "TZS" }))}</div>
                      <TotalLine label="rentals.monthly_cost" value={formatTzs(daily.monthlyCost)} />
                    </>
                  )}
                </Block>
                <Block n={2} title="rentals.block.pricing" hint="rentals.block.pricing_hint">
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {v.rate_from === "costs" ? numberField("billable_days", "rentals.billable_days", { step: 0.5, hint: "rentals.billable_days_hint" }) : null}
                    {v.rate_from === "costs" ? numberField("markup_pct", "rentals.markup_pct", { unit: "%", step: 0.1, hint: "rentals.markup_hint" }) : null}
                    {numberField("standby_factor", "rentals.standby_factor", { step: 0.05, max: 1, hint: "rentals.standby_factor_hint" })}
                    {numberField("daily_vat_pct", "rentals.vat_pct", { unit: "%", step: 0.1, max: 100 })}
                  </div>
                  <div className="grid items-start gap-4 sm:grid-cols-2">
                    <Field orientation="horizontal" className="rounded-lg border px-3 py-2.5">
                      <FieldLabel htmlFor="card-fuel" className="flex-1">
                        {t("rentals.fuel_included")}
                        <span className="block text-xs font-normal text-muted-foreground">{t("rentals.fuel_included_hint")}</span>
                      </FieldLabel>
                      <Switch id="card-fuel" checked={!!v.fuel_included} onCheckedChange={(x) => set("fuel_included", x)} />
                    </Field>
                    {v.fuel_included ? numberField("fuel_per_day_tzs", "rentals.fuel_per_day", { unit: "TZS" }) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {v.rate_from === "costs" ? <Figure label="rentals.daily_cost" value={money(daily.dailyCost)} /> : null}
                    <Figure label="rentals.daily_rate_used" value={money(daily.dailyRate)} strong />
                    <Figure label="rentals.standby_rate" value={money(daily.standbyRate)} />
                  </div>
                </Block>
                <Block n={3} title="rentals.block.utilisation" hint="rentals.settings.check_hint">
                  <div className="grid gap-4 sm:grid-cols-3">
                    {checkField("rental_days", "rentals.rental_days")}
                    {checkField("standby_days", "rentals.standby_days")}
                    {checkField("other", "rentals.other_charges", "TZS")}
                  </div>
                </Block>
                <Block n={4} title="rentals.block.charges" hint="rentals.block.charges_hint" last>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Figure label="rentals.rental_charge" value={formatTzs(daily.rental)} />
                    <Figure label="rentals.standby_charge" value={formatTzs(daily.standby)} />
                    {v.fuel_included ? <Figure label="rentals.fuel_charge" value={formatTzs(daily.fuel)} /> : null}
                    <Figure label="rentals.other_charges" value={formatTzs(chk("other"))} />
                    <Figure label="rentals.subtotal" value={formatTzs(daily.subtotal)} />
                    <Figure label="rentals.vat" value={formatTzs(daily.vat)} />
                    <Figure label="rentals.total" value={formatTzs(daily.total)} strong />
                    {v.rate_from === "costs" ? <Figure label="rentals.profit" value={money(daily.profit)} /> : null}
                  </div>
                </Block>
              </TabsContent>

              <TabsContent value="km" className="space-y-5">
                {/* As the KM workbook: a method (KM only or Fixed + Excess), its rates, then opening and closing km. */}
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">{t("rentals.settings.km_choose")}</p>
                  <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("rentals.method")}>
                    {(["km_only", "fixed_excess"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={kmView === m}
                        onClick={() => setKmView(m)}
                        className={cn(
                          "rounded-lg border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                          kmView === m ? "border-primary bg-primary/10 ring-1 ring-primary" : "hover:border-primary/60",
                        )}
                      >
                        <span className="flex items-center gap-2 text-sm font-semibold">
                          <span className={cn("size-4 rounded-full border-2", kmView === m ? "border-primary bg-primary" : "border-muted-foreground/50")} aria-hidden="true" />
                          {t(`rentals.method.${m}`)}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">{t(`rentals.method.${m}_hint`)}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {kmView === "km_only" ? (
                  <section className="space-y-4 border-t pt-5">
                    <h3 className="text-sm font-semibold">{t("rentals.settings.km_rates")}</h3>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field>
                        <FieldLabel htmlFor="card-km-rate-from">{t("rentals.km_rate_from")}</FieldLabel>
                        <Select value={String(v.km_rate_from)} onValueChange={(x) => set("km_rate_from", String(x))}>
                          <SelectTrigger id="card-km-rate-from" className="h-10 w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="typed">{t("rentals.km_rate_from.typed")}</SelectItem>
                            <SelectItem value="costs">{t("rentals.km_rate_from.costs")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                      {v.km_rate_from === "costs" ? null : numberField("rate_per_km_tzs", "rentals.rate_per_km", { unit: "TZS" })}
                    </div>
                    {v.km_rate_from === "costs" ? (
                      <div className="space-y-4 rounded-lg border p-4">
                        <div>
                          <p className="text-sm font-semibold">{t("rentals.block.cost_builder")}</p>
                          <p className="text-xs text-muted-foreground">{t("rentals.block.cost_builder_hint")}</p>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{KM_COSTS.map(([k, label, hint]) => numberField(k, label, { unit: "TZS", hint }))}</div>
                        <TotalLine label="rentals.km_cost.total" value={formatTzs(builder.monthlyCost)} />
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                          {numberField("km_expected_km", "rentals.km_cost.expected_km", { unit: "km", step: 1 })}
                          {numberField("km_markup_pct", "rentals.markup_pct", { unit: "%", step: 0.1 })}
                          <Figure label="rentals.km_cost.cost_per_km" value={formatTzs(builder.costPerKm)} />
                          <Figure label="rentals.km_cost.rate_per_km" value={formatTzs(builder.ratePerKm)} strong />
                        </div>
                      </div>
                    ) : null}
                    <div className="grid gap-4 sm:grid-cols-2">{numberField("km_vat_pct", "rentals.vat_pct", { unit: "%", step: 0.1, max: 100 })}</div>
                  </section>
                ) : (
                  <section className="space-y-4 border-t pt-5">
                    <h3 className="text-sm font-semibold">{t("rentals.settings.km_rates")}</h3>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {numberField("fixed_fee_tzs", "rentals.fixed_fee", { unit: "TZS" })}
                      {numberField("included_km", "rentals.included_km", { unit: "km" })}
                      {numberField("excess_rate_tzs", "rentals.excess_rate", { unit: "TZS" })}
                      {numberField("km_vat_pct", "rentals.vat_pct", { unit: "%", step: 0.1, max: 100 })}
                    </div>
                  </section>
                )}

                {/* A rental to check the rates on (not saved): opening and closing km, as the workbook. */}
                <section className="space-y-4 border-t pt-5">
                  <div>
                    <h3 className="text-sm font-semibold">{t("rentals.settings.check_title")}</h3>
                    <p className="text-xs text-muted-foreground">{t("rentals.settings.km_check_hint")}</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    {checkField("opening_km", "rentals.opening_km", "km")}
                    {checkField("closing_km", "rentals.closing_km", "km")}
                  </div>
                  {kmRunBad ? <p className="text-sm font-medium text-danger">{t("rentals.settings.check_odometer")}</p> : null}
                  {kmView === "km_only" ? (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                      <Figure label="rentals.km_run" value={`${formatNumber(kmOnly.kmRun ?? 0)} km`} />
                      <Figure label="rentals.rate_per_km" value={money(kmRate)} />
                      <Figure label="rentals.rental_charge" value={formatTzs(kmOnly.rental)} />
                      <Figure label="rentals.vat" value={formatTzs(kmOnly.vat)} />
                      <Figure label="rentals.total" value={formatTzs(kmOnly.total)} strong />
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <Figure label="rentals.km_run" value={`${formatNumber(excess.kmRun ?? 0)} km`} />
                      <Figure label="rentals.included_km" value={`${formatNumber(num("included_km") ?? 0)} km`} />
                      <Figure label="rentals.settings.excess_km" value={`${formatNumber(excess.billableKm ?? 0)} km`} />
                      <Figure label="rentals.fixed_fee" value={formatTzs(num("fixed_fee_tzs") ?? 0)} />
                      <Figure label="rentals.settings.excess_charge" value={formatTzs((excess.billableKm ?? 0) * (num("excess_rate_tzs") ?? 0))} />
                      <Figure label="rentals.rental_charge" value={formatTzs(excess.rental)} />
                      <Figure label="rentals.vat" value={formatTzs(excess.vat)} />
                      <Figure label="rentals.total" value={formatTzs(excess.total)} strong />
                    </div>
                  )}
                </section>
              </TabsContent>
            </Tabs>

            <Field>
              <FieldLabel htmlFor="card-notes">{t("common.notes")}</FieldLabel>
              <Textarea id="card-notes" value={String(v.notes)} onChange={(e) => set("notes", e.target.value)} />
            </Field>
          </div>
          <DialogFooter className="border-t px-5 py-4 sm:px-6">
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
