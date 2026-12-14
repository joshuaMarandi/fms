"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { GraduationCap, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/patterns/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { DRIVER_CATEGORIES, NEEDS, type CourseType, type DriverCategory, type Need } from "@/lib/training-matrix";
import { t } from "@/i18n";

/** A short code for a new training from its name, not used by another one. */
function courseCode(name: string, taken: string[]) {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "training";
  let code = base;
  for (let i = 2; taken.includes(code); i++) code = `${base}_${i}`;
  return code;
}

/**
 * The trainings of the driver training matrix: name, matrix heading, certificate, how often it is done,
 * how long it stays valid and what each driver category needs of it. Training records, the matrix,
 * certificates and refresher dates follow this list.
 */
export function TrainingCoursesCard({ companyId, courses, canEdit }: { companyId: string; courses: CourseType[]; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<CourseType | "new" | null>(null);

  async function remove(c: CourseType) {
    const { error } = await createClient().from("training_course_types").update({ deleted_at: new Date().toISOString() }).eq("id", c.id!);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("settings.training.deleted"));
    router.refresh();
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <GraduationCap className="size-4" aria-hidden="true" /> {t("settings.training.title")}
          </CardTitle>
          <CardDescription className="max-w-3xl">{t("settings.training.description")}</CardDescription>
        </div>
        {canEdit ? (
          <Button type="button" className="h-10" onClick={() => setEditing("new")}>
            <Plus /> {t("settings.training.add")}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-225 text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pr-3 font-medium">#</th>
              <th className="py-2 pr-3 font-medium">{t("settings.training.name")}</th>
              <th className="py-2 pr-3 font-medium">{t("settings.training.frequency")}</th>
              <th className="py-2 pr-3 font-medium">{t("settings.training.validity")}</th>
              {DRIVER_CATEGORIES.map((c) => (
                <th key={c} className="py-2 pr-3 text-center font-medium">
                  {t(`driver_category.${c}`)}
                </th>
              ))}
              <th className="py-2">
                <span className="sr-only">{t("common.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {courses.map((c, i) => (
              <tr key={c.id ?? c.code} className="border-b align-top last:border-0">
                <td className="py-2 pr-3 text-muted-foreground tabular-nums">{i + 1}</td>
                <td className="py-2 pr-3">
                  <span className="block font-medium">{c.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {c.short} · {c.certificate}
                  </span>
                </td>
                <td className="py-2 pr-3">{c.frequency || "—"}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{c.validity ? t("settings.training.months", { count: c.validity }) : t("expenses.trainings.done_once")}</td>
                {DRIVER_CATEGORIES.map((k) => (
                  <td key={k} className="py-2 pr-3 text-center" title={t(`training.need.${c.needs[k]}`)}>
                    {c.needs[k] === "N" ? <span className="text-muted-foreground">—</span> : t(`training.need.${c.needs[k]}`)}
                  </td>
                ))}
                <td className="py-1 text-right whitespace-nowrap">
                  {canEdit ? (
                    <>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(c)}>
                        <Pencil /> {t("common.edit")}
                      </Button>
                      <ConfirmDialog
                        trigger={
                          <Button type="button" variant="ghost" size="sm" className="text-danger" aria-label={`${t("common.delete")} ${c.name}`}>
                            <Trash2 />
                          </Button>
                        }
                        description={t("settings.training.confirm_delete")}
                        destructive
                        confirmLabel={t("common.delete")}
                        onConfirm={() => remove(c)}
                      />
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
            {courses.length === 0 ? (
              <tr>
                <td colSpan={5 + DRIVER_CATEGORIES.length} className="py-4 text-center text-muted-foreground">
                  {t("settings.training.none")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </CardContent>
      <CourseDialog key={editing === "new" ? "new" : (editing?.id ?? "none")} course={editing} companyId={companyId} courses={courses} onClose={() => setEditing(null)} />
    </Card>
  );
}

function CourseDialog({ course, companyId, courses, onClose }: { course: CourseType | "new" | null; companyId: string; courses: CourseType[]; onClose: () => void }) {
  const router = useRouter();
  const c = course && course !== "new" ? course : null;
  const [name, setName] = React.useState(c?.name ?? "");
  const [short, setShort] = React.useState(c?.short ?? "");
  const [certificate, setCertificate] = React.useState(c?.certificate ?? "");
  const [frequency, setFrequency] = React.useState(c?.frequency ?? "");
  const [validity, setValidity] = React.useState(c?.validity ? String(c.validity) : "");
  const [needs, setNeeds] = React.useState<Record<DriverCategory, Need>>(c?.needs ?? { light_vehicle: "M", bus: "M", hgv: "M", tanker: "M" });
  const [order, setOrder] = React.useState(String(c?.sortOrder ?? courses.length + 1));
  const [busy, setBusy] = React.useState(false);
  if (!course) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error(t("settings.training.need_name"));
      return;
    }
    setBusy(true);
    const values = {
      name: name.trim(),
      short_name: short.trim() || null,
      certificate: certificate.trim() || null,
      frequency: frequency.trim() || null,
      validity_months: validity.trim() === "" ? null : Math.max(1, Math.round(Number(validity))),
      need_light_vehicle: needs.light_vehicle,
      need_bus: needs.bus,
      need_hgv: needs.hgv,
      need_tanker: needs.tanker,
      sort_order: Number(order) || courses.length + 1,
    };
    const supabase = createClient();
    const { error } = c
      ? await supabase.from("training_course_types").update(values).eq("id", c.id!)
      : await supabase.from("training_course_types").insert({ ...values, company_id: companyId, code: courseCode(values.name, courses.map((x) => x.code)) });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success(t("settings.training.saved"));
    onClose();
    router.refresh();
  }

  const field = (id: string, label: string, input: React.ReactNode, hint?: string) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {input}
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{c ? t("settings.training.edit") : t("settings.training.add")}</DialogTitle>
          <DialogDescription>{t("settings.training.dialog_hint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">{field("tc-name", t("settings.training.name"), <Input id="tc-name" className="h-10" value={name} onChange={(e) => setName(e.target.value)} />)}</div>
          {field("tc-short", t("settings.training.short"), <Input id="tc-short" className="h-10" value={short} onChange={(e) => setShort(e.target.value)} placeholder={name} />, t("settings.training.short_hint"))}
          {field("tc-cert", t("settings.training.certificate"), <Input id="tc-cert" className="h-10" value={certificate} onChange={(e) => setCertificate(e.target.value)} placeholder={name ? `${name} certificate` : ""} />, c ? t("settings.training.certificate_hint") : undefined)}
          {field("tc-frequency", t("settings.training.frequency"), <Input id="tc-frequency" className="h-10" value={frequency} onChange={(e) => setFrequency(e.target.value)} placeholder="1–2 years" />)}
          {field("tc-validity", t("settings.training.validity"), <Input id="tc-validity" className="h-10" type="number" min={1} value={validity} onChange={(e) => setValidity(e.target.value)} />, t("settings.training.validity_hint"))}
          {DRIVER_CATEGORIES.map((k) =>
            field(
              `tc-need-${k}`,
              t(`driver_category.${k}`),
              <Select value={needs[k]} onValueChange={(v) => setNeeds({ ...needs, [k]: v as Need })}>
                <SelectTrigger id={`tc-need-${k}`} className="h-10 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NEEDS.map((n) => (
                    <SelectItem key={n} value={n}>
                      {t(`training.need.${n}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>,
            ),
          )}
          {field("tc-order", t("settings.training.order"), <Input id="tc-order" className="h-10" type="number" min={1} value={order} onChange={(e) => setOrder(e.target.value)} />)}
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
