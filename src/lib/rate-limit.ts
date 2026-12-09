import "server-only";
import { headers } from "next/headers";

/**
 * A simple limit on how often the public forms and links (no sign-in) can be used: registration,
 * password reset, approval and confirmation links, finance uploads. Counted in this server process
 * (each process counts on its own), so it stops floods and scripts, not a careful person.
 */
const hits = new Map<string, number[]>();

/** True when this key may go ahead (and counts it); false when it went over `limit` in `windowMs`. */
export function allow(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  // Keep the memory small: forget keys that went quiet.
  if (hits.size > 20_000) {
    for (const [k, list] of hits) if (list.every((t) => now - t > windowMs)) hits.delete(k);
  }
  return true;
}

/** The visitor's address, as the web server in front passes it on. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

/** allow() for the visitor's address. */
export async function allowIp(name: string, limit: number, windowMs: number): Promise<boolean> {
  return allow(`${name}:${await clientIp()}`, limit, windowMs);
}
