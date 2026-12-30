import "server-only";
import { createClient } from "@/lib/supabase/server";
import { currentStep, VERIFY_TABLES } from "@/lib/approval-steps";
import type { PendingStep } from "@/components/patterns/pending-stamp";
import type { RequestAction } from "@/components/patterns/action-history";
import { t } from "@/i18n";

type Who = { userId: string; can: (resource: string, action: "approve") => boolean };

/**
 * The step of this request waiting on the signed-in person (for their stamp), else null.
 * The database decides (my_pending_step); before that function is installed, the same rule from
 * the permissions: a submitted request at a step this person approves, raised by someone else.
 */
export async function loadPendingStep(table: string, resource: string, record: Record<string, unknown>, who: Who): Promise<PendingStep | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_pending_step", { p_table: table, p_id: record.id as string });
  if (!error) return (data as PendingStep | null) ?? null;

  if (record.status !== "submitted" || record.created_by === who.userId) return null;
  const step = currentStep(table, record);
  if (!who.can(step?.resource ?? resource, "approve")) return null;
  const label = step ? t(step.label) : t("approval.title");
  return { step: step?.step ?? "approval", label, kind: VERIFY_TABLES.has(table) || /verif/i.test(label) ? "verify" : "approve" };
}

/** Every action on the request, oldest first, with each person's name, role and signature. */
export async function loadRequestActions(table: string, id: string): Promise<RequestAction[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_actions", { p_table: table, p_id: id });
  if (error || !Array.isArray(data)) return [];
  return data as RequestAction[];
}

/** The position (role) of whoever takes the next action, for the requester to see; null when none. */
export async function loadNextPositions(table: string, id: string): Promise<string[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("next_action_positions", { p_table: table, p_id: id });
  if (error || !Array.isArray(data) || !data.length) return null;
  return data as string[];
}
