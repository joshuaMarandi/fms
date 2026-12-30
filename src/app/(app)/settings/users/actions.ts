"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ActionResult } from "@/lib/data/records";
import { inviteUserServer } from "@/lib/users/invite";

export async function inviteUser(input: { email: string; full_name: string; phone?: string; role_id: string; job_title?: string; department?: string; sex?: "male" | "female" | null }): Promise<ActionResult<{ id: string; driverId?: string | null }>> {
  const res = await inviteUserServer(input);
  if (res.ok) revalidatePath("/settings/users");
  return res;
}

export async function setUserRoles(userId: string, primaryRoleId: string, extraRoleIds: string[]): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { data: existing, error: e1 } = await supabase.from("user_roles").select("role_id, is_primary").eq("user_id", userId);
  if (e1) return { ok: false, error: e1.message };
  const wanted = new Set([primaryRoleId, ...extraRoleIds]);
  const have = new Set((existing ?? []).map((r: { role_id: string }) => r.role_id));

  // Clear the old primary flag first so the unique index is not violated.
  const oldPrimary = (existing ?? []).find((r: { is_primary: boolean }) => r.is_primary) as { role_id: string } | undefined;
  if (oldPrimary && oldPrimary.role_id !== primaryRoleId) {
    const { error } = await supabase.from("user_roles").update({ is_primary: false }).eq("user_id", userId).eq("role_id", oldPrimary.role_id);
    if (error) return { ok: false, error: error.message, hint: error.hint ?? undefined };
  }
  for (const roleId of have) {
    if (!wanted.has(roleId)) {
      const { error } = await supabase.from("user_roles").delete().eq("user_id", userId).eq("role_id", roleId);
      if (error) return { ok: false, error: error.message, hint: error.hint ?? undefined };
    }
  }
  for (const roleId of wanted) {
    const isPrimary = roleId === primaryRoleId;
    if (have.has(roleId)) {
      const { error } = await supabase.from("user_roles").update({ is_primary: isPrimary }).eq("user_id", userId).eq("role_id", roleId);
      if (error) return { ok: false, error: error.message, hint: error.hint ?? undefined };
    } else {
      const { error } = await supabase.from("user_roles").insert({ user_id: userId, role_id: roleId, is_primary: isPrimary });
      if (error) return { ok: false, error: error.message, hint: error.hint ?? undefined };
    }
  }
  revalidatePath("/settings/users");
  return { ok: true, data: null };
}

export async function setUserActive(userId: string, active: boolean): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ is_active: active }).eq("id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings/users");
  return { ok: true, data: null };
}

export async function updateUserProfile(userId: string, values: { full_name?: string; job_title?: string | null; department?: string | null; driver_id?: string | null; phone?: string | null; sex?: "male" | "female" | null }): Promise<ActionResult<null>> {
  const supabase = await createClient();
  if (values.full_name !== undefined && !values.full_name.trim()) return { ok: false, error: "Name is required." };
  const { error } = await supabase.from("profiles").update(values).eq("id", userId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/settings/users");
  return { ok: true, data: null };
}

export async function setAdminCeiling(userId: string, resourceKeys: string[]): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { data: existing, error: e1 } = await supabase.from("admin_ceilings").select("resource_key").eq("user_id", userId);
  if (e1) return { ok: false, error: e1.message };
  const have = new Set((existing ?? []).map((r: { resource_key: string }) => r.resource_key));
  const want = new Set(resourceKeys);
  for (const k of have) {
    if (!want.has(k)) {
      const { error } = await supabase.from("admin_ceilings").delete().eq("user_id", userId).eq("resource_key", k);
      if (error) return { ok: false, error: error.message };
    }
  }
  for (const k of want) {
    if (!have.has(k)) {
      const { error } = await supabase.from("admin_ceilings").insert({ user_id: userId, resource_key: k });
      if (error) return { ok: false, error: error.message };
    }
  }
  revalidatePath("/settings/users");
  return { ok: true, data: null };
}

/** Delete a user: the database check and unlinking first, then the login account. */
export async function deleteUser(userId: string): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_company_user", { p_user: userId });
  if (error) return { ok: false, error: error.message, hint: error.hint ?? undefined };
  const { error: authErr } = await createAdminClient().auth.admin.deleteUser(userId);
  if (authErr && authErr.status !== 404) return { ok: false, error: `The user was removed, but the login account could not be deleted: ${authErr.message}` };
  revalidatePath("/settings/users");
  revalidatePath("/platform/users");
  return { ok: true, data: null };
}
