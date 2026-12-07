"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

/** Switch maintenance mode on (developers) or off (developers and owners). */
export async function setMaintenance(input: { on: boolean; message?: string; endsAt?: string | null }): Promise<Result> {
  await requireSession();
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_maintenance", {
    p_on: input.on,
    p_message: input.message?.trim() || null,
    p_ends_at: input.endsAt || null,
  });
  if (error) return { ok: false, error: error.hint === "permission_denied" ? "Only a developer can change maintenance mode." : error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Owners: give or take the Developer role. */
export async function setDeveloper(userId: string, on: boolean): Promise<Result> {
  await requireSession();
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_developer", { p_user: userId, p_on: on });
  if (error) {
    if (error.hint === "last_developer") return { ok: false, error: "Switch maintenance mode off first: this is the last developer." };
    if (error.hint === "permission_denied") return { ok: false, error: "Only a system owner can give or take the Developer role." };
    return { ok: false, error: error.message };
  }
  revalidatePath("/settings/owners");
  return { ok: true };
}
