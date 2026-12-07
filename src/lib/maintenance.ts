import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type MaintenanceState = {
  on: boolean;
  message: string | null;
  ends_at: string | null;
  started_at: string | null;
  started_by: string | null;
  /** This user keeps working while maintenance is on. */
  is_developer: boolean;
  is_owner: boolean;
  /** False when the database has no maintenance yet (the migration has not run). */
  available: boolean;
};

const OFF: MaintenanceState = { on: false, message: null, ends_at: null, started_at: null, started_by: null, is_developer: false, is_owner: false, available: false };

/** Maintenance mode, as this user sees it (once per request). */
export const loadMaintenance = cache(async (): Promise<MaintenanceState> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("maintenance_state");
  if (error || !data) return OFF;
  return { ...OFF, ...(data as Partial<MaintenanceState>), available: true };
});
