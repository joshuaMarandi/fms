"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { StatusChip } from "@/components/patterns/status-chip";
import { createClient } from "@/lib/supabase/client";
import { t } from "@/i18n";

export type LeaveType = {
  id: string;
  name: string;
  days: number;
  appliesTo: "all" | "male" | "female";
  active: boolean;
  /** Annual Leave: a person's leave plan for the year can give other days. */
  annual: boolean;
  sortOrder: number;
  /** Leave requests and leave plan periods using this type. */
  records: number;
};

const APPLIES_TO: LeaveType["appliesTo"][] = ["all", "male", "female"];
const days = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * The company's leave types: days a year, who may take them and whether they can still be chosen.
 * Leave requests offer only the active types a person may take, and the database checks the same.
 */
export function LeaveTypesClient({ companyId, types, canCreate, canEdit, canDelete }: { companyId: string; types: LeaveType[]; canCreate: boolean; canEdit: boolean; canDelete: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<LeaveType | "new" | null>(null);

  async function setActive(lt: LeaveType, active: boolean) {
    const { error } = await createClient().from("leave_categories").update({ is_active: active }).eq("id", lt.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(active ? t("settings.leave.activated", { name: lt.name }) : t("settings.leave.deactivated", { name: lt.name }));
    router.refresh();
  }

  async function remove(lt: LeaveType) {
    const { error } = await createClient().from("leave_categories").delete().eq("id", lt.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("settings.leave.deleted", { name: lt.name }));
    router.refresh();
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="size-4" aria-hidden="true" /> {t("settings.leave.types")}
          </CardTitle>
          <CardDescription className="max-w-3xl">{t("settings.leave.types_description")}</CardDescription>
        </div>
        {canCreate ? (
          <Button type="button" className="h-10" onClick={() => setEditing("new")}>
            <Plus /> {t("settings.leave.add")}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-160 text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pr-3 font-medium">{t("settings.leave.type")}</th>
              <th className="py-2 pr-3 text-right font-medium">{t("settings.leave.days")}</th>
              <th className="py-2 pr-3 font-medium">{t("settings.leave.applies_to")}</th>
              <th className="py-2 pr-3 font-medium">{t("common.status")}</th>
              <th className="py-2 text-right font-medium">{t("common.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {types.map((lt) => (
              <tr key={lt.id} className="border-b align-middle last:border-0">
                <td className="py-2 pr-3">
                  <span className="block font-medium">{lt.name}</span>
                  {lt.annual ? <span className="block text-xs text-muted-foreground">{t("settings.leave.annual_hint")}</span> : null}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{days(lt.days)}</td>
                <td className="py-2 pr-3">{t(`settings.leave.applies.${lt.appliesTo}`)}</td>
                <td className="py-2 pr-3">
                  <StatusChip status={lt.active ? "active" : "inactive"} />
                </td>
                <td className="py-1 text-right whitespace-nowrap">
                  {canEdit ? (
                    <>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(lt)}>
                        <Pencil /> {t("common.edit")}
                      </Button>
                      {lt.active ? (
                        <ConfirmDialog
                          trigger={
                            <Button type="button" variant="ghost" size="sm">
                              <Power /> {t("settings.leave.deactivate")}
                            </Button>
                          }
                          title={t("settings.leave.deactivate_title", { name: lt.name })}
                          description={t("settings.leave.deactivate_confirm")}
                          confirmLabel={t("settings.leave.deactivate")}
                          onConfirm={() => setActive(lt, false)}
                        />
                      ) : (
                        <ConfirmDialog
                          trigger={
                            <Button type="button" variant="ghost" size="sm">
                              <Power /> {t("settings.leave.activate")}
                            </Button>
                          }
                          title={t("settings.leave.activate_title", { name: lt.name })}
                          description={t("settings.leave.activate_confirm")}
                          confirmLabel={t("settings.leave.activate")}
                          onConfirm={() => setActive(lt, true)}
                        />
                      )}
                    </>
                  ) : null}
                  {canDelete && lt.records === 0 ? (
                    <ConfirmDialog
                      trigger={
                        <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${lt.name}`}>
                          <Trash2 />
                        </Button>
                      }
                      title={t("settings.leave.delete_title", { name: lt.name })}
                      description={t("settings.leave.delete_confirm")}
                      destructive
                      confirmLabel={t("common.delete")}
                      onConfirm={() => remove(lt)}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
            {types.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-4 text-center text-muted-foreground">
                  {t("settings.leave.none")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {canDelete && types.some((lt) => lt.records > 0) ? <p className="mt-3 text-xs text-muted-foreground">{t("settings.leave.in_use_hint")}</p> : null}
      </CardContent>
      <LeaveTypeDialog key={editing === "new" ? "new" : (editing?.id ?? "none")} type={editing} companyId={companyId} types={types} onClose={() => setEditing(null)} />
    </Card>
  );
}

function LeaveTypeDialog({ type, companyId, types, onClose }: { type: LeaveType | "new" | null; companyId: string; types: LeaveType[]; onClose: () => void }) {
  const router = useRouter();
  const lt = type && type !== "new" ? type : null;
  const [name, setName] = React.useState(lt?.name ?? "");
  const [daysText, setDaysText] = React.useState(lt ? String(lt.days) : "");
  const [appliesTo, setAppliesTo] = React.useState<LeaveType["appliesTo"]>(lt?.appliesTo ?? "all");
  const [active, setActive] = React.useState(lt?.active ?? true);
  const [busy, setBusy] = React.useState(false);
  if (!type) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    const d = Number(daysText);
    if (!n) {
      toast.error(t("settings.leave.need_name"));
      return;
    }
    if (types.some((x) => x.id !== lt?.id && x.name.trim().toLowerCase() === n.toLowerCase())) {
      toast.error(t("settings.leave.name_taken", { name: n }));
      return;
    }
    if (daysText.trim() === "" || !Number.isFinite(d) || d < 0 || d > 366) {
      toast.error(t("settings.leave.need_days"));
      return;
    }
    setBusy(true);
    const values = { name: n, days_entitled: Math.round(d * 2) / 2, applies_to: appliesTo, is_active: active };
    const supabase = createClient();
    const { error } = lt
      ? await supabase.from("leave_categories").update(values).eq("id", lt.id)
      : await supabase.from("leave_categories").insert({ ...values, company_id: companyId, counts_against_balance: false, sort_order: Math.max(0, ...types.map((x) => x.sortOrder)) + 1 });
    setBusy(false);
    if (error) {
      toast.error(error.code === "23505" ? t("settings.leave.name_taken", { name: n }) : error.message);
      return;
    }
    toast.success(t("settings.leave.saved", { name: n }));
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{lt ? t("settings.leave.edit") : t("settings.leave.add")}</DialogTitle>
          <DialogDescription>{t("settings.leave.dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <Field>
            <FieldLabel htmlFor="lt-name">{t("settings.leave.type")}</FieldLabel>
            <Input id="lt-name" required className="h-10" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="lt-days">{t("settings.leave.days")}</FieldLabel>
              <Input id="lt-days" required className="h-10" type="number" inputMode="decimal" min={0} max={366} step={0.5} value={daysText} onChange={(e) => setDaysText(e.target.value)} />
              {lt?.annual ? <FieldDescription>{t("settings.leave.annual_hint")}</FieldDescription> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="lt-applies">{t("settings.leave.applies_to")}</FieldLabel>
              <Select value={appliesTo} onValueChange={(v) => setAppliesTo(v as LeaveType["appliesTo"])}>
                <SelectTrigger id="lt-applies" className="h-10 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {APPLIES_TO.map((a) => (
                    <SelectItem key={a} value={a}>
                      {t(`settings.leave.applies.${a}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field orientation="horizontal" className="rounded-lg border px-3 py-2">
            <FieldLabel htmlFor="lt-active" className="flex-1">
              {active ? t("status.active") : t("status.inactive")}
              <span className="block text-xs font-normal text-muted-foreground">{t("settings.leave.active_hint")}</span>
            </FieldLabel>
            <Switch id="lt-active" checked={active} onCheckedChange={setActive} />
          </Field>
          {lt && lt.records > 0 ? <p className="text-xs text-muted-foreground">{t("settings.leave.edit_keeps_records")}</p> : null}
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
