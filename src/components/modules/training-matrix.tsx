"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { ExportMenu } from "@/components/patterns/export-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TRAINING_COURSES, frequencyKey, isRequired, type Need, type TrainingCourse } from "@/lib/training-matrix";
import { deleteRecord, saveRecord } from "@/lib/data/records";
import { cn, formatDate, todayISO } from "@/lib/utils";
import { t } from "@/i18n";

/** A training planned for a driver (no document); open until the training is recorded. */
export type MatrixPlan = { id: string; date: string; notes: string | null };
export type MatrixCell = {
  course: TrainingCourse;
  need: Need | null;
  done: string | null;
  until: string | null;
  state: "valid" | "due" | "expired" | "missing";
  plan?: MatrixPlan | null;
  /** The latest training of the course: its trainer and the record it is on. */
  trainer?: string | null;
  trainingId?: string | null;
};
export type MatrixDriver = { id: string; name: string; categories: string[]; cells: MatrixCell[]; missing: number };

/** Short column headings (the full name is the tooltip). */
const SHORT: Record<TrainingCourse, string> = {
  hse_induction: "HSE induction",
  defensive_driving: "Defensive driving",
  journey_fatigue: "Journey & fatigue",
  pretrip_ivms: "Pre-trip & IVMS",
  off_road: "Off-road",
  passenger_rollover: "Passenger & rollover",
  load_securement: "Load securement",
  dangerous_goods: "Dangerous goods",
  loading_fire: "Loading & fire",
  first_aid: "First aid",
};

/**
 * The training matrix: each active driver against the trainings their categories need, with the state
 * of each (valid, due soon, expired or missing). Required gaps are red; optional ones are grey.
 */
export function TrainingMatrix({ drivers, canAdd, canPlan = false, canExport = false }: { drivers: MatrixDriver[]; canAdd: boolean; canPlan?: boolean; canExport?: boolean }) {
  const [query, setQuery] = React.useState("");
  const [planning, setPlanning] = React.useState<{ driver: MatrixDriver; cell: MatrixCell } | null>(null);
  const q = query.trim().toLowerCase();
  const shown = drivers.filter((d) => !q || d.name.toLowerCase().includes(q));
  const exportColumns = [
    { key: "driver", header: t("inspections.driver_name") },
    { key: "categories", header: t("drivers.categories") },
    ...TRAINING_COURSES.map((c) => ({ key: c, header: `${SHORT[c]} (${t(frequencyKey(c))})` })),
    { key: "missing", header: t("training.state.missing") },
  ];
  const exportRows = shown.map((d) => ({
    driver: d.name,
    categories: d.categories.map((c) => t(`driver_category.${c}`)).join(", "),
    ...Object.fromEntries(d.cells.map((cell) => [cell.course, cellText(cell)])),
    missing: d.missing,
  }));

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="text-base">{t("training.matrix_title")}</CardTitle>
          <CardDescription className="max-w-3xl">{t("training.matrix_hint")}</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExport ? <ExportMenu columns={exportColumns} rows={exportRows} filename="training-matrix" title={t("training.matrix_title")} subtitle={q ? `${t("training.search")}: ${query}` : undefined} /> : null}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("training.search")} aria-label={t("training.search")} className="h-10 w-56 pl-9" />
          </div>
        </div>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-275 border-separate border-spacing-0 text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="sticky left-0 z-10 border-b bg-card py-2 pr-3 text-sm font-medium">
                {t("inspections.driver_name")}
              </th>
              {TRAINING_COURSES.map((c) => (
                <th key={c} scope="col" className="border-b px-1.5 py-2 text-center font-medium" title={t(`expenses.trainings.course.${c}`)}>
                  {SHORT[c]}
                  {/* How often it is done (Frequency/Validity of the document). */}
                  <span className="block text-[10px] font-normal text-muted-foreground/80">{t(frequencyKey(c))}</span>
                </th>
              ))}
              <th scope="col" className="border-b px-2 py-2 font-medium">
                <span className="sr-only">{t("common.status")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((d) => (
              <tr key={d.id} className="align-top">
                <th scope="row" className="sticky left-0 z-10 border-b bg-card py-2 pr-3 text-left font-normal">
                  <Link href={`/drivers/${d.id}`} className="block text-sm font-medium hover:underline">
                    {d.name}
                  </Link>
                  <span className={cn("block", d.categories.length ? "text-muted-foreground" : "font-medium text-warning")}>
                    {d.categories.length ? d.categories.map((c) => t(`driver_category.${c}`)).join(", ") : t("training.no_category")}
                  </span>
                </th>
                {d.cells.map((cell) => (
                  <td key={cell.course} className="border-b px-1 py-1.5">
                    {/* A course done opens its details; a gap opens the plan (for those who plan). */}
                    {cell.done || cell.plan || (canPlan && cell.need !== "N") ? (
                      <button type="button" className="block w-full rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => setPlanning({ driver: d, cell })} aria-label={`${cell.done ? t("training.view_course") : t("training.plan.add")}: ${d.name}, ${t(`expenses.trainings.course.${cell.course}`)}`}>
                        <Cell cell={cell} />
                      </button>
                    ) : (
                      <Cell cell={cell} />
                    )}
                  </td>
                ))}
                <td className="border-b px-2 py-2 whitespace-nowrap">
                  {d.categories.length === 0 ? null : d.missing ? (
                    <span className="status-chip status-chip-danger">{t("training.missing_count", { count: d.missing })}</span>
                  ) : (
                    <span className="status-chip status-chip-success">{t("training.all_done")}</span>
                  )}
                  {canAdd ? (
                    <Button asChild variant="ghost" size="sm" className="ml-1 h-7 px-2" title={t("training.record")}>
                      <Link href={`/expenses/trainings/mandatory/new?driver=${d.id}`} aria-label={`${t("training.record")}: ${d.name}`}>
                        <Plus />
                      </Link>
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
      {planning ? <PlanDialog driver={planning.driver} cell={planning.cell} canPlan={canPlan && planning.cell.need !== "N"} onClose={() => setPlanning(null)} /> : null}
    </Card>
  );
}

const REVALIDATE = ["/expenses/trainings/mandatory", "/expenses/trainings/matrix"];

/** A course of a driver: when it was last done (by whom, until when), and its plan: a date, no document. */
function PlanDialog({ driver, cell, canPlan, onClose }: { driver: MatrixDriver; cell: MatrixCell; canPlan: boolean; onClose: () => void }) {
  const router = useRouter();
  const [date, setDate] = React.useState(cell.plan?.date ?? todayISO());
  const [notes, setNotes] = React.useState(cell.plan?.notes ?? "");
  const [pending, start] = React.useTransition();
  const done = (msg: string) => {
    toast.success(msg);
    onClose();
    router.refresh();
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{cell.done ? t(`expenses.trainings.course.${cell.course}`) : cell.plan ? t("training.plan.edit") : t("training.plan.add")}</DialogTitle>
          <DialogDescription>
            {driver.name} · {cell.done ? "" : `${t(`expenses.trainings.course.${cell.course}`)} `}({t(frequencyKey(cell.course))})
          </DialogDescription>
        </DialogHeader>
        {cell.done ? (
          <div className="space-y-3 rounded-lg border p-3 text-sm">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">{t("expenses.trainings.date_completed")}</dt>
                <dd className="font-medium">{formatDate(cell.done)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("expenses.trainings.trainer")}</dt>
                <dd className="font-medium">{cell.trainer || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("expenses.trainings.refresher")}</dt>
                <dd className="font-medium">{cell.until ? formatDate(cell.until) : t("expenses.trainings.done_once")}</dd>
              </div>
            </dl>
            {cell.trainingId ? (
              <Button asChild variant="outline" size="sm">
                <Link href={`/expenses/trainings/mandatory/${cell.trainingId}`}>{t("training.open_record")}</Link>
              </Button>
            ) : null}
          </div>
        ) : null}
        {canPlan ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await saveRecord({ table: "training_plans", id: cell.plan?.id ?? null, values: { driver_id: driver.id, course: cell.course, planned_date: date, notes }, revalidate: REVALIDATE });
              if (!res.ok) {
                toast.error(res.error);
                return;
              }
              done(t("training.plan.saved"));
            });
          }}
        >
          <Field>
            <FieldLabel htmlFor="plan-date">{t("training.plan.date")}</FieldLabel>
            <Input id="plan-date" type="date" required className="h-10" value={date} onChange={(e) => setDate(e.target.value)} />
            <FieldDescription>{t("training.plan.description")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="plan-notes">{t("training.plan.notes")}</FieldLabel>
            <Textarea id="plan-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <DialogFooter className="gap-2">
            {cell.plan ? (
              <Button
                type="button"
                variant="outline"
                className="mr-auto text-danger"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await deleteRecord("training_plans", cell.plan!.id, REVALIDATE);
                    if (!res.ok) {
                      toast.error(res.error);
                      return;
                    }
                    done(t("training.plan.removed"));
                  })
                }
              >
                {t("training.plan.remove")}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {cell.done && !cell.plan ? t("training.plan.save_next") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
        ) : (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A cell as plain text, for export (as the matrix shows it). */
function cellText(cell: MatrixCell): string {
  const needText = cell.need ? t(`training.need.${cell.need}`) : "";
  const plan = cell.plan ? t("training.plan.on", { date: formatDate(cell.plan.date) }) : "";
  if (cell.state === "missing") {
    if (cell.need === "N" && !plan) return "";
    const base = isRequired(cell.need) ? t("training.state.missing") : needText;
    return [plan || base, plan ? needText : ""].filter(Boolean).join(" · ");
  }
  const text =
    cell.state === "valid"
      ? cell.until
        ? t("training.state.valid", { date: formatDate(cell.until) })
        : t("training.state.once", { date: formatDate(cell.done) })
      : cell.state === "due"
        ? t("training.state.due", { date: formatDate(cell.until) })
        : t("training.state.expired", { date: formatDate(cell.until) });
  return [text, needText, plan].filter(Boolean).join(" · ");
}

function Cell({ cell }: { cell: MatrixCell }) {
  const required = isRequired(cell.need);
  const needText = cell.need ? t(`training.need.${cell.need}`) : "";
  if (cell.need === "N" && cell.state === "missing" && !cell.plan) return <span className="block rounded-md px-1.5 py-1 text-center text-muted-foreground/60">—</span>;
  const planLine = cell.plan ? <span className="block text-[10px] font-medium text-info">{t("training.plan.on", { date: formatDate(cell.plan.date) })}</span> : null;
  if (cell.state === "missing" && cell.plan) {
    return (
      <span className="block rounded-md bg-info-bg px-1.5 py-1 text-center leading-tight text-info" title={`${t(`expenses.trainings.course.${cell.course}`)} · ${needText}`}>
        {t("training.plan.on", { date: formatDate(cell.plan.date) })}
        {cell.need ? <span className="block text-[10px] opacity-75">{needText}</span> : null}
      </span>
    );
  }
  const tone =
    cell.state === "valid"
      ? "bg-success-bg text-success"
      : cell.state === "due"
        ? "bg-warning-bg text-warning"
        : required
          ? "bg-danger-bg text-danger"
          : "bg-muted/50 text-muted-foreground";
  const text =
    cell.state === "missing"
      ? required
        ? t("training.state.missing")
        : needText
      : cell.state === "valid"
        ? cell.until
          ? t("training.state.valid", { date: formatDate(cell.until) })
          : t("training.state.once", { date: formatDate(cell.done) })
        : cell.state === "due"
          ? t("training.state.due", { date: formatDate(cell.until) })
          : t("training.state.expired", { date: formatDate(cell.until) });
  return (
    <span className={cn("block rounded-md px-1.5 py-1 text-center leading-tight", tone)} title={`${t(`expenses.trainings.course.${cell.course}`)} · ${needText}`}>
      {cell.state !== "missing" ? <Check className="mx-auto mb-0.5 size-3.5" aria-label={t("training.done")} /> : null}
      {text}
      {cell.need && cell.state !== "missing" ? <span className="block text-[10px] opacity-75">{needText}</span> : null}
      {planLine}
    </span>
  );
}
