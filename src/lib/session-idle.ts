/**
 * Signing out after a while without activity. Shared by every open tab through localStorage: activity
 * in one tab keeps them all signed in, and signing out in one signs out all of them.
 */
// 30 minutes: long forms (a leave request, a timesheet) are read and checked without touching the
// screen for a while; 5 minutes signed active users out.
export const IDLE_MINUTES = 30;
export const IDLE_MS = IDLE_MINUTES * 60_000;
/** The warning (with a countdown) shows this long before the sign out. */
export const IDLE_WARNING_MS = 60_000;

export const LAST_ACTIVITY_KEY = "fms.lastActivity";
export const SIGNED_OUT_KEY = "fms.signedOutAt";
export const SESSION_START_KEY = "fms.sessionStart";

/** Records activity now (also right after signing in, so an old time never signs the user out). */
export function markActive(now = Date.now()) {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
  } catch {
    // storage blocked (private mode): this tab still counts on its own
  }
}

/** Right after signing in: the idle count and the session clock start now, in every tab. */
export function startSession() {
  const now = Date.now();
  markActive(now);
  try {
    localStorage.setItem(SESSION_START_KEY, String(now));
    localStorage.removeItem(SIGNED_OUT_KEY);
  } catch {
    // storage blocked: the clock starts from the login token
  }
}

export function lastActivity(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** h:mm:ss (hours keep counting past 24). */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}
