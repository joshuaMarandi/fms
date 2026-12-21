import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { PendingStep } from "@/components/patterns/pending-stamp";
import type { RequestAction } from "@/components/patterns/action-history";

/** The step of this request waiting on the signed-in person (for their stamp), else null. */
export async function loadPendingStep(table: string, id: string): Promise<PendingStep | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_pending_step", { p_table: table, p_id: id });
  if (error || !data) return null;
  return data as PendingStep;
}

/** Every action on the request, oldest first, with each person's name, role and signature. */
export async function loadRequestActions(table: string, id: string): Promise<RequestAction[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_actions", { p_table: table, p_id: id });
  if (error || !Array.isArray(data)) return [];
  return data as RequestAction[];
}
