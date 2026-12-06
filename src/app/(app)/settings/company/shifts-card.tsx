"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Clock, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { callRpc } from "@/lib/data/records";
import { shiftCode, type MealAllowanceMode } from "@/lib/shifts";
import { formatTzs } from "@/lib/utils";
import { t } from "@/i18n";

export type ShiftRow = { id: string; code: string; name: string; time_from: string; time_to: string; break_from: string | null; break_to: string | null; allowance_tzs: number | null; sort_order: number };

const hhmm = (v: string | null | undefined) => (v ? String(v).slice(0, 5) : "");

/**
 * The company's shifts (as many as it works, with their times and rest break) and its meal allowance:
 * paid per shift worked, not offered, or typed on each day. The roster rotation and the timesheet use
 * them.
 */
export function ShiftsCard({ companyId, shifts, mealAllowance, canEdit }: { companyId: string; shifts: ShiftRow[]; mealAllowance: MealAllowanceMode; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<ShiftRow | "new" | null>(null);
  const [mode, setMode] = React.useState<MealAllowanceMode>(mealAllowance);

  async function saveMode(next: MealAllowanceMode) {
    setMode(next);
    const res = await callRpc("set_company_setting", { p_key: "meal_allowance", p_value: next }, ["/settings/company", "/expenses/timesheet"]);
    if (!res.ok) {
      setMode(mode);
      toast.error(res.error);
      return;
    }
    toast.success(t("settings.company.saved"));
    router.refresh();
  }

  async function remove(s: ShiftRow) {
    const { error } = await createClient().from("company_shifts").update({ deleted_at: new Date().toISOString() }).eq("id", s.id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("settings.shifts.deleted"));
    router.refresh();
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="size-4" aria-hidden="true" /> {t("settings.shifts.title")}
          </CardTitle>
          <CardDescription className="max-w-3xl">{t("settings.shifts.description")}</CardDescription>
        </div>
        {canEdit ? (
          <Button type="button" className="h-10" onClick={() => setEditing("new")}>
            <Plus /> {t("settings.shifts.add")}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 font-medium">#</th>
                <th className="py-2 pr-3 font-medium">{t("settings.shifts.name")}</th>
                <th className="py-2 pr-3 font-medium">{t("settings.shifts.time")}</th>
                <th className="py-2 pr-3 font-medium">{t("settings.shifts.break")}</th>
                {mode === "per_shift" ? <th className="py-2 pr-3 text-right font-medium">{t("settings.shifts.allowance")}</th> : null}
                <th className="py-2">
                  <span className="sr-only">{t("common.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s, i) => (
                <tr key={s.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 text-muted-foreground tabular-nums">{i + 1}</td>
                  <td className="py-2 pr-3 font-medium">{s.name}</td>
                  <td className="py-2 pr-3 tabular-nums">
                    {hhmm(s.time_from)}–{hhmm(s.time_to)}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{s.break_from && s.break_to ? `${hhmm(s.break_from)}–${hhmm(s.break_to)}` : "—"}</td>
                  {mode === "per_shift" ? <td className="py-2 pr-3 text-right tabular-nums">{s.allowance_tzs ? formatTzs(Number(s.allowance_tzs)) : "—"}</td> : null}
                  <td className="py-1 text-right whitespace-nowrap">
                    {canEdit ? (
                      <>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(s)}>
                          <Pencil /> {t("common.edit")}
                        </Button>
                        {shifts.length > 1 ? (
                          <ConfirmDialog
                            trigger={
                              <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${s.name}`}>
                                <Trash2 />
                              </Button>
                            }
                            description={t("settings.shifts.confirm_delete")}
                            destructive
                            confirmLabel={t("common.delete")}
                            onConfirm={() => remove(s)}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t("settings.meal.title")}</legend>
          <RadioGroup value={mode} onValueChange={(v) => saveMode(v as MealAllowanceMode)} disabled={!canEdit} className="grid gap-2 md:grid-cols-3">
            {(["per_shift", "none", "typed"] as const).map((m) => (
              <label key={m} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary/5">
                <RadioGroupItem value={m} className="mt-0.5" />
                <span>
                  <span className="block font-medium">{t(`settings.meal.${m}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`settings.meal.${m}_hint`)}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      </CardContent>
      <ShiftDialog key={editing === "new" ? "new" : (editing?.id ?? "none")} shift={editing} companyId={companyId} shifts={shifts} showAllowance={mode === "per_shift"} onClose={() => setEditing(null)} />
    </Card>
  );
}

function ShiftDialog({ shift, companyId, shifts, showAllowance, onClose }: { shift: ShiftRow | "new" | null; companyId: string; shifts: ShiftRow[]; showAllowance: boolean; onClose: () => void }) {
  const router = useRouter();
  const s = shift && shift !== "new" ? shift : null;
  const [name, setName] = React.useState(s?.name ?? "");
  const [from, setFrom] = React.useState(hhmm(s?.time_from));
  const [to, setTo] = React.useState(hhmm(s?.time_to));
  const [bFrom, setBFrom] = React.useState(hhmm(s?.break_from));
  const [bTo, setBTo] = React.useState(hhmm(s?.break_to));
  const [allowance, setAllowance] = React.useState(s?.allowance_tzs != null ? String(s.allowance_tzs) : "");
  const [order, setOrder] = React.useState(String(s?.sort_order ?? shifts.length + 1));
  const [busy, setBusy] = React.useState(false);
  if (!shift) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !from || !to) {
      toast.error(t("settings.shifts.need"));
      return;
    }
    if ((bFrom && !bTo) || (!bFrom && bTo)) {
      toast.error(t("settings.shifts.need_break"));
      return;
    }
    setBusy(true);
    const values = {
      name: name.trim(),
      time_from: from,
      time_to: to,
      break_from: bFrom || null,
      break_to: bTo || null,
      allowance_tzs: allowance.trim() === "" ? null : Number(allowance),
      sort_order: Number(order) || shifts.length + 1,
    };
    const supabase = createClient();
    const { error } = s
      ? await supabase.from("company_shifts").update(values).eq("id", s.id)
      : await supabase.from("company_shifts").insert({ ...values, company_id: companyId, code: shiftCode(values.name, shifts.map((x) => x.code)) });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("settings.shifts.saved"));
    onClose();
    router.refresh();
  }

  const field = (id: string, label: string, input: React.ReactNode) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {input}
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{s ? t("settings.shifts.edit") : t("settings.shifts.add")}</DialogTitle>
          <DialogDescription>{t("settings.shifts.dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          {field("sh-name", t("settings.shifts.name"), <Input id="sh-name" className="h-10" value={name} onChange={(e) => setName(e.target.value)} placeholder="Day" />)}
          {field("sh-order", t("settings.shifts.order"), <Input id="sh-order" className="h-10" type="number" min={1} value={order} onChange={(e) => setOrder(e.target.value)} />)}
          {field("sh-from", t("settings.shifts.from"), <Input id="sh-from" className="h-10" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />)}
          {field("sh-to", t("settings.shifts.to"), <Input id="sh-to" className="h-10" type="time" value={to} onChange={(e) => setTo(e.target.value)} />)}
          {field("sh-bfrom", t("settings.shifts.break_from"), <Input id="sh-bfrom" className="h-10" type="time" value={bFrom} onChange={(e) => setBFrom(e.target.value)} />)}
          {field("sh-bto", t("settings.shifts.break_to"), <Input id="sh-bto" className="h-10" type="time" value={bTo} onChange={(e) => setBTo(e.target.value)} />)}
          {showAllowance
            ? field("sh-allowance", t("settings.shifts.allowance"), <Input id="sh-allowance" className="h-10" type="number" min={0} step={100} value={allowance} onChange={(e) => setAllowance(e.target.value)} placeholder="0" />)
            : null}
          <DialogFooter className="sm:col-span-2">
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
