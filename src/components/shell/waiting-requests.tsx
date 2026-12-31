"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { callRpc } from "@/lib/data/records";
import { t } from "@/i18n";

export type Waiting = { record_id: string; table_name: string; step: string; step_label: string; kind: "approve" | "verify" | null; request: string | null; summary: string | null; requester: string | null; since: string; path: string };
/** The older function (vehicle requests only), used until the new one is installed. */
type OldWaiting = { record_id: string; table_name: string; step: string; step_label: string; summary: string | null; requester: string | null; since: string };

const POLL_MS = 60_000;

const WaitingContext = React.createContext<{ items: Waiting[]; loadedAt: number }>({ items: [], loadedAt: 0 });

/**
 * The requests waiting on the signed-in person, checked every minute, on focus and after each page
 * change. The box on the right and the counts in the sidebar both read this one list.
 */
export function WaitingRequestsProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [items, setItems] = React.useState<Waiting[]>([]);
  const [loadedAt, setLoadedAt] = React.useState(0);

  const load = React.useCallback(async () => {
    if (!enabled) return;
    const res = await callRpc<Waiting[]>("my_waiting_requests_all", {});
    if (res.ok) setItems(res.data ?? []);
    else {
      const old = await callRpc<OldWaiting[]>("my_waiting_requests", {});
      if (old.ok) setItems((old.data ?? []).map((w) => ({ ...w, kind: "approve", request: t("waiting.vehicle_request"), path: `/daily-use/trip-requests/${w.record_id}` })));
    }
    setLoadedAt(Date.now());
  }, [enabled]);

  React.useEffect(() => {
    if (!enabled) return;
    const id = requestAnimationFrame(() => void load());
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelAnimationFrame(id);
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled, load]);

  // Check again after moving between pages (a decision just made clears it).
  React.useEffect(() => {
    if (!enabled) return;
    const id = window.setTimeout(() => void load(), 400);
    return () => window.clearTimeout(id);
  }, [pathname, enabled, load]);

  const value = React.useMemo(() => ({ items: enabled ? items : [], loadedAt }), [items, loadedAt, enabled]);
  return <WaitingContext.Provider value={value}>{children}</WaitingContext.Provider>;
}

export function useWaitingRequests() {
  return React.useContext(WaitingContext);
}

/** How many waiting requests open under any of these menu paths (each request counted once). */
export function waitingUnder(items: Waiting[], paths: (string | null | undefined)[]) {
  const bases = paths.map((p) => (p ?? "").split("?")[0].replace(/\/+$/, "")).filter(Boolean);
  if (!bases.length) return 0;
  return items.filter((w) => bases.some((b) => w.path === b || w.path.startsWith(b + "/"))).length;
}
