/**
 * Unsaved form entries kept in this browser tab (sessionStorage), so a sign out (idle, or a session
 * that really expired) does not lose what was typed: after signing in again on the same page, the
 * entries come back. Cleared once the record is saved or the form is cancelled.
 */
const PREFIX = "fms.draft:";
/** A draft older than this is not offered again. */
const MAX_AGE_MS = 12 * 60 * 60_000;

export function draftKey(userId: string, schemaKey: string, recordId: string | null) {
  return `${PREFIX}${userId}:${schemaKey}:${recordId ?? "new"}`;
}

/** Signatures and files are not kept (too large; signed again). */
function strip(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v && typeof v === "object" && !Array.isArray(v) && "method" in (v as object) && "signed_at" in (v as object)) continue;
    out[k] = v;
  }
  return out;
}

export function saveDraft(key: string, values: Record<string, unknown>) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), values: strip(values) }));
  } catch {
    // storage full or blocked: nothing kept
  }
}

export function readDraft(key: string, notBefore?: string | null): Record<string, unknown> | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const d = JSON.parse(raw) as { at: number; values: Record<string, unknown> };
    // Too old, or the record was saved (by anyone) after the draft was kept.
    if (Date.now() - d.at > MAX_AGE_MS || (notBefore && new Date(notBefore).getTime() > d.at)) {
      sessionStorage.removeItem(key);
      return null;
    }
    return d.values;
  } catch {
    return null;
  }
}

export function clearDraft(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing to clear
  }
}
