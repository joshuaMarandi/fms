"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, CheckCircle2, CircleDashed, Send, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { StatusChip } from "./status-chip";
import { SignatureField, SignatureSummary, type SignatureValue } from "./signature-field";
import { ConfirmDialog } from "./confirm-dialog";
import { SearchSelect } from "./search-select";
import { usePermissions } from "@/components/permissions/provider";
import { callRpc } from "@/lib/data/records";
import { cn, formatDate } from "@/lib/utils";
import { LINK_TABLES, STAGED_STEPS, VERIFY_TABLES, currentStep } from "@/lib/approval-steps";
import { t } from "@/i18n";
import { workflowMessage } from "@/lib/workflow-messages";

export type ApprovalExtraField =
  | { name: string; label: string; control: "select"; options: { value: string; label: string }[]; required?: boolean }
  | { name: string; label: string; control: "number" | "text"; required?: boolean; defaultValue?: string | number };

export type RequestLike = {
  id: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "completed";
  created_at: string;
  created_by?: string | null;
  updated_at?: string;
  submitted_at?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  approver_signature?: SignatureValue | null;
  rejection_reason?: string | null;
  approver_name?: string | null;
  approval_step?: string | null;
};

/** Texts with a verification wording (key + "_verify"). */
const VERIFY_WORDS = new Set(["approval.submit_for_approval", "approval.approve", "approval.confirm_approve", "approval.approved_by", "approval.not_submitted", "approval.signature", "approval.decided"]);

/** A step already signed (earlier steps of a request with several steps). */
export type StepSignoff = { step: string; signer_name: string | null; created_at: string };

/**
 * Shows the request status, the decision radio (Approve or Reject), required reason on reject,
 * signature block and status timeline. Used for vehicle, fuel, maintenance, tyre, wash, leave and timesheets.
 */
/** Where the request is now and who acts next (request_next_action in the database). */
export type NextAction = { step: string; label: string; positions: string[]; canDecide: boolean };

export function ApprovalPanel({
  table,
  resource,
  request,
  approverName,
  nextAction,
  extraFields,
  revalidate = [],
  canSubmit,
  signoffs = [],
  children,
}: {
  table: string;
  resource: string;
  request: RequestLike;
  approverName?: string | null;
  /** The current stage and who acts on it; when given, it also decides whether this person may decide. */
  nextAction?: NextAction | null;
  /** Extra inputs collected on approve (assigned driver, vehicle, approved litres...) */
  extraFields?: ApprovalExtraField[];
  revalidate?: string[];
  /** Whether the current user may submit the draft (defaults to edit permission) */
  canSubmit?: boolean;
  /** Steps already approved, for requests with several steps. */
  signoffs?: StepSignoff[];
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const { can } = usePermissions();
  // Petty cash is verified, not approved: the same steps, other words.
  const verify = VERIFY_TABLES.has(table);
  const w = (key: string, vars?: Record<string, string | number>) => t(verify && VERIFY_WORDS.has(key) ? `${key}_verify` : key, vars);
  const [decision, setDecision] = React.useState<"approved" | "rejected" | "">("");
  const [reason, setReason] = React.useState("");
  const [signature, setSignature] = React.useState<SignatureValue | null>(null);
  const [extra, setExtra] = React.useState<Record<string, string>>(() => Object.fromEntries((extraFields ?? []).map((f) => [f.name, f.control !== "select" && f.defaultValue !== undefined ? String(f.defaultValue) : ""])));
  const [busy, setBusy] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  // Several steps: the step waiting decides who may approve (fleet manager, then HR or the HOD...).
  const steps = STAGED_STEPS[table];
  const waiting = currentStep(table, request);
  // The database says who may decide the current stage (the same rule the decision checks).
  // A trip request's journey plan steps are signed on the plan card, not here.
  const canApprove =
    request.status === "submitted" &&
    (nextAction !== undefined
      ? !!nextAction?.canDecide && (table !== "vehicle_requests" || nextAction.step === "approval")
      : waiting
        ? can(waiting.resource, "approve")
        : can(resource, "approve"));
  // A request raised by someone who may approve it is approved straight away, once the follow-up details are filled.
  const canSelfApprove = !steps && can(resource, "approve") && (request.status === "draft" || request.status === "rejected");
  // Extra inputs (such as the approved amount) belong to the first step only.
  const shownExtras = !steps || waiting?.step === "approval" ? (extraFields ?? []) : [];
  const mayEdit = canSubmit ?? can(resource, "edit");

  async function submit() {
    setBusy(true);
    const res = await callRpc("submit_request", { p_table: table, p_id: request.id }, revalidate);
    setBusy(false);
    if (!res.ok) toast.error(res.error);
    else {
      toast.success(workflowMessage(table, { action: "submitted" }));
      router.refresh();
    }
  }

  function validateExtras() {
    const errs: Record<string, string> = {};
    for (const f of shownExtras) if (f.required && !extra[f.name]) errs[f.name] = t("form.required");
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function selfApprove() {
    if (!validateExtras()) {
      toast.error(t("form.fix_errors"));
      return;
    }
    setBusy(true);
    const submitted = await callRpc("submit_request", { p_table: table, p_id: request.id }, revalidate);
    if (!submitted.ok) {
      setBusy(false);
      toast.error(submitted.error);
      return;
    }
    const res = await callRpc("approve_request", { p_table: table, p_id: request.id, p_signature: signature, p_extra: Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== "")) }, revalidate);
    setBusy(false);
    if (!res.ok) toast.error(res.error);
    else toast.success(workflowMessage(table, { action: "self_approved" }));
    router.refresh();
  }

  async function decide() {
    if (!decision) return;
    const errs: Record<string, string> = {};
    if (decision === "rejected" && !reason.trim()) errs.reason = t("approval.reason_required");
    if (decision === "approved") {
      for (const f of shownExtras) if (f.required && !extra[f.name]) errs[f.name] = t("form.required");
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const res =
      decision === "approved"
        ? await callRpc("approve_request", { p_table: table, p_id: request.id, p_signature: signature, p_extra: Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== "")) }, revalidate)
        : await callRpc("reject_request", { p_table: table, p_id: request.id, p_reason: reason.trim() }, revalidate);
    setBusy(false);
    if (!res.ok) toast.error(res.error);
    else {
      // The words follow what was done (verified or approved, or rejected) and say the next step.
      toast.success(decision === "rejected" ? workflowMessage(table, { action: "rejected" }) : workflowMessage(table, { action: "decided", step: waiting }));
      setDecision("");
      router.refresh();
    }
  }

  const approveInputs = (
    <>
      {shownExtras.map((f) => (
        <Field key={f.name} data-invalid={!!errors[f.name]}>
          <FieldLabel htmlFor={`extra-${f.name}`}>
            {f.label}
            {f.required ? <span className="text-danger"> *</span> : null}
          </FieldLabel>
          {f.control === "select" ? (
            <SearchSelect id={`extra-${f.name}`} value={extra[f.name] ?? ""} onChange={(v) => setExtra({ ...extra, [f.name]: v })} options={f.options} invalid={!!errors[f.name]} />
          ) : (
            <Input id={`extra-${f.name}`} type={f.control} inputMode={f.control === "number" ? "decimal" : undefined} className="h-10" value={extra[f.name] ?? ""} onChange={(e) => setExtra({ ...extra, [f.name]: e.target.value })} />
          )}
          {errors[f.name] ? <FieldError>{errors[f.name]}</FieldError> : null}
        </Field>
      ))}
      <SignatureField value={signature} onChange={setSignature} label={w("approval.signature")} />
    </>
  );

  const approvedNow = request.status === "approved" || request.status === "completed";
  const timeline: { label: string; date?: string | null; state: "done" | "danger" | "pending"; who?: string | null }[] = [
    { label: t("status.draft"), date: request.created_at, state: "done" },
    { label: t("status.submitted"), date: request.status === "draft" ? null : (request.submitted_at ?? request.updated_at), state: request.status === "draft" ? "pending" : "done" },
  ];
  if (steps) {
    // Each step in turn: signed, waiting, or (on a rejection) where it stopped.
    const reached = waiting ? steps.indexOf(waiting) : approvedNow ? steps.length : -1;
    steps.forEach((s, i) => {
      const signed = signoffs.filter((x) => x.step === s.step).pop();
      const last = i === steps.length - 1;
      if (request.status === "rejected") {
        timeline.push(signed ? { label: t(s.label), date: signed.created_at, state: "done", who: signed.signer_name } : { label: t(s.label), state: "pending" });
      } else if (i < reached || (last && approvedNow)) {
        timeline.push({ label: t(s.label), date: last ? request.approved_at : signed?.created_at, state: "done", who: last ? (approverName ?? request.approver_name) : signed?.signer_name });
      } else {
        timeline.push({ label: t(s.label), state: "pending" });
      }
    });
    if (request.status === "rejected") timeline.push({ label: t("status.rejected"), date: request.approved_at, state: "danger" });
  } else {
    timeline.push(
      request.status === "rejected"
        ? { label: t("status.rejected"), date: request.approved_at, state: "danger" }
        : { label: t("status.approved"), date: approvedNow ? request.approved_at : null, state: approvedNow ? "done" : "pending" },
    );
  }
  if (request.status === "completed") timeline.push({ label: t("status.completed"), date: request.updated_at, state: "done" });

  // The card asks for something from this user: it looks like the next thing to do.
  const submitNeeded = !canSelfApprove && (request.status === "draft" || request.status === "rejected") && mayEdit;
  const actionNeeded = canApprove || canSelfApprove || submitNeeded;
  const decided = approvedNow || request.status === "rejected";
  const who = approverName ?? request.approver_name ?? "";
  // One stage name everywhere: the database's, else the step of a staged request.
  const stage = nextAction?.label ?? (request.status === "submitted" ? (waiting ? t(waiting.label) : t("approval.title")) : null);

  return (
    <Card
      className={cn(
        "overflow-hidden",
        actionNeeded ? "border-2 border-primary shadow-md" : decided ? (request.status === "rejected" ? "border-l-4 border-l-danger" : "border-l-4 border-l-success") : undefined,
      )}
    >
      <CardHeader className={cn(actionNeeded ? "bg-primary text-primary-foreground [.border-b]:pb-4" : undefined, "gap-1.5 py-4")}>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>{actionNeeded && canApprove ? t("approval.needs_your_approval") : t("approval.title")}</span>
          <span className="flex flex-wrap items-center gap-2">
            <StatusChip status={request.status} label={verify && request.status === "approved" ? t("status.verified") : undefined} />
          </span>
        </CardTitle>
        <CardDescription className={actionNeeded ? "text-primary-foreground" : undefined}>
          {request.status === "draft"
            ? w("approval.not_submitted")
            : request.status === "submitted"
              ? LINK_TABLES.has(table) || waiting
                ? t("approval.sent_by_link")
                : null
              : request.status === "rejected"
                ? t("approval.rejected_by", { name: who })
                : w("approval.approved_by", { name: who })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-5">
        {/* Where it is now and who acts next: one box, the same for everyone. */}
        {stage && (nextAction || request.status === "submitted") ? (
          <dl className={cn("grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-2", canApprove ? "border-primary/30 bg-primary/5" : "border-warning/30 bg-warning-bg")}>
            <div>
              <dt className="text-xs font-medium text-muted-foreground">{t("approval.current_stage")}</dt>
              <dd className="font-semibold text-foreground">{stage}</dd>
            </div>
            {nextAction ? (
              <div>
                <dt className="text-xs font-medium text-muted-foreground">{t("approval.next_action")}</dt>
                <dd className="font-semibold text-foreground">
                  {canApprove || (nextAction.canDecide && nextAction.step === "requester")
                    ? t("approval.next_action_you")
                    : nextAction.positions.length
                      ? nextAction.positions.join(", ")
                      : t("approval.next_action_nobody")}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {/* The outcome, once decided: who and when. */}
        {decided ? (
          <div className={cn("flex items-start gap-3 rounded-lg p-3 text-sm", request.status === "rejected" ? "bg-danger-bg text-danger" : "bg-success-bg text-success")}>
            {request.status === "rejected" ? <XCircle className="mt-0.5 size-5 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden="true" />}
            <div>
              <p className="font-semibold">{request.status === "rejected" ? t("approval.rejected_by", { name: who }) : w("approval.approved_by", { name: who })}</p>
              {request.approved_at ? <p className="text-xs opacity-90">{t(request.status === "rejected" ? "approval.rejected_on" : "approval.approved_on", { date: formatDate(request.approved_at, true) })}</p> : null}
              {request.status === "rejected" && request.rejection_reason ? (
                <p className="mt-2 text-foreground">
                  <span className="font-medium">{t("approval.reason")}: </span>
                  {request.rejection_reason}
                </p>
              ) : null}
              {request.status === "rejected" && mayEdit && LINK_TABLES.has(table) ? <p className="mt-2 text-xs text-foreground/80">{t("approval.resume_hint")}</p> : null}
            </div>
          </div>
        ) : null}

        {children}

        <ol className="flex flex-wrap gap-x-6 gap-y-3" aria-label={t("approval.timeline")}>
          {timeline.map((step) => (
            <li key={step.label} className="flex min-w-36 items-start gap-2 text-sm">
              {step.state === "done" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : step.state === "danger" ? <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" /> : <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
              <span>
                <span className={cn("block font-medium", step.state === "pending" ? "text-muted-foreground" : undefined)}>{step.label}</span>
                {step.date ? <span className="block text-xs text-muted-foreground">{formatDate(step.date, true)}</span> : null}
                {step.who ? <span className="block text-xs text-muted-foreground">{step.who}</span> : null}
              </span>
            </li>
          ))}
        </ol>

        {approvedNow && request.approver_signature ? (
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{w("approval.signature")}</p>
            <SignatureSummary value={request.approver_signature} />
          </div>
        ) : null}

        {canSelfApprove ? (
          <div className="space-y-4 rounded-lg border border-primary/40 bg-muted/40 p-4">
            <div>
              <p className="text-sm font-semibold">{t("approval.self_title")}</p>
              <p className="text-xs text-muted-foreground">{t("approval.self_description")}</p>
            </div>
            <div className="space-y-3">{approveInputs}</div>
            <ConfirmDialog
              trigger={
                <Button type="button" size="lg" className="h-11 w-full" disabled={busy}>
                  <Check /> {busy ? t("common.saving") : t("approval.self_approve")}
                </Button>
              }
              title={w("approval.confirm_approve")}
              confirmLabel={t("approval.self_approve")}
              onConfirm={selfApprove}
            />
            {mayEdit ? (
              <button type="button" className="w-full text-center text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={submit} disabled={busy}>
                {t("approval.self_other")}
              </button>
            ) : null}
          </div>
        ) : submitNeeded ? (
          <Button type="button" size="lg" className="h-11 w-full" onClick={submit} disabled={busy}>
            <Send /> {w("approval.submit_for_approval")}
          </Button>
        ) : null}

        {canApprove ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Button type="button" size="lg" className="h-12 bg-success text-base font-semibold text-on-success hover:bg-success/90" onClick={() => { setErrors({}); setDecision("approved"); }} disabled={busy}>
              <Check /> {w("approval.approve")}
            </Button>
            <Button type="button" size="lg" variant="outline" className="h-12 border-danger text-base font-semibold text-danger hover:bg-danger-bg hover:text-danger" onClick={() => { setErrors({}); setDecision("rejected"); }} disabled={busy}>
              <X /> {t("approval.reject")}
            </Button>
          </div>
        ) : null}

        {/* Approve or Reject: confirmed in a dialog, with what each needs (details and signature, or the reason). */}
        <Dialog open={canApprove && !!decision} onOpenChange={(o) => (!o && !busy ? setDecision("") : undefined)}>
          <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{decision === "approved" ? w("approval.confirm_approve") : t("approval.confirm_reject")}</DialogTitle>
              {stage ? <DialogDescription>{t("approval.stage", { step: stage })}</DialogDescription> : null}
            </DialogHeader>
            <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
              {decision === "approved" ? approveInputs : null}
              {decision === "rejected" ? (
                <Field data-invalid={!!errors.reason}>
                  <FieldLabel htmlFor={`reason-${request.id}`}>
                    {t("approval.reason")} <span className="text-danger">*</span>
                  </FieldLabel>
                  <Textarea id={`reason-${request.id}`} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("approval.reason_placeholder")} aria-invalid={!!errors.reason} />
                  {errors.reason ? <FieldError>{errors.reason}</FieldError> : null}
                </Field>
              ) : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDecision("")} disabled={busy}>
                {t("common.cancel")}
              </Button>
              <Button type="button" onClick={decide} disabled={busy} className={decision === "rejected" ? "bg-danger text-on-danger hover:bg-danger/90" : "bg-success text-on-success hover:bg-success/90"}>
                {busy ? t("common.saving") : decision === "approved" ? w("approval.approve") : t("approval.reject")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
