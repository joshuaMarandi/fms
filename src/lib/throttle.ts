import "server-only";

const lastRun = new Map<string, number>();

/** True at most once per `everyMs` for this name in this server process (and counts the run). */
export function dueEvery(name: string, everyMs: number): boolean {
  const now = Date.now();
  if (now - (lastRun.get(name) ?? 0) < everyMs) return false;
  lastRun.set(name, now);
  return true;
}
