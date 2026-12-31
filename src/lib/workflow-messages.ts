/**
 * The words for every workflow action, in one place, so the toast on screen and the SMS and email
 * name the same action and the same next step.
 *
 * - Submitted, next step a verification: "Submitted for verification."
 * - Submitted, next step an approval:    "Submitted for approval."
 * - A verification done:                 "Verified. Next step: HOD approval." (or "Verified." at the end)
 * - An approval done:                    "Approved. Next step: HR approval." (or "Approved." at the end)
 * - A rejection:                         "Rejected. The requester can change it and send it again."
 */
import { STAGED_STEPS, VERIFY_TABLES, type ApprovalStep } from "@/lib/approval-steps";
import { t } from "@/i18n";

export type StepKind = "verify" | "approve";

/** A step that verifies (petty cash spends, any step named a verification) rather than approves. */
export function stepKind(table: string, step: ApprovalStep | null | undefined): StepKind {
  if (VERIFY_TABLES.has(table)) return "verify";
  return step && /verif/i.test(step.label) ? "verify" : "approve";
}

/** The first step a request waits on once sent. */
export function firstStep(table: string): ApprovalStep | null {
  return STAGED_STEPS[table]?.[0] ?? null;
}

/** The step after this one, if there is one. */
export function nextStep(table: string, step: ApprovalStep | null | undefined): ApprovalStep | null {
  const steps = STAGED_STEPS[table];
  if (!steps || !step) return null;
  const i = steps.findIndex((s) => s.step === step.step);
  return i >= 0 ? (steps[i + 1] ?? null) : null;
}

/** The past-tense word for the final decision: "approved" or "verified" (used in the SMS and email). */
export function outcomeWord(table: string): "approved" | "verified" {
  return VERIFY_TABLES.has(table) ? "verified" : "approved";
}

export type WorkflowAction =
  | { action: "submitted"; next?: ApprovalStep | null }
  | { action: "decided"; step?: ApprovalStep | null }
  | { action: "self_approved" }
  | { action: "rejected" };

/** The message for an action just done on a request of this table. */
export function workflowMessage(table: string, a: WorkflowAction): string {
  switch (a.action) {
    case "submitted": {
      const next = a.next === undefined ? firstStep(table) : a.next;
      return stepKind(table, next) === "verify" ? t("workflow.submitted_for_verification") : t("workflow.submitted_for_approval");
    }
    case "decided": {
      const done = stepKind(table, a.step) === "verify" ? t("workflow.verified") : t("workflow.approved");
      const next = nextStep(table, a.step);
      return next ? `${done} ${t("workflow.next_step", { step: t(next.label) })}` : done;
    }
    case "self_approved":
      return VERIFY_TABLES.has(table) ? t("workflow.verified") : t("workflow.approved");
    case "rejected":
      return t("workflow.rejected");
  }
}
