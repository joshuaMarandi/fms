"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlarmClock, ArrowRight, BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { startNavigationProgress } from "@/components/shell/navigation-progress";
import { useWaitingRequests, type Waiting } from "./waiting-requests";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

const SNOOZE_KEY = "fms.waiting.snoozeUntil";
const SNOOZE_MS = 10 * 60_000;

const readSnooze = () => {
  try {
    return Number(window.localStorage.getItem(SNOOZE_KEY) ?? 0);
  } catch {
    return 0;
  }
};

/**
 * Every request waiting on the signed-in person (any kind: trips, fuel, leave, petty cash...), in a
 * box fixed on the right of every page. Work goes on underneath; the box cannot be closed. It goes
 * away once the requests are dealt with, or for 10 minutes with "Skip for 10 minutes", then comes back.
 * It hides on the page of a request it lists.
 */
export function WaitingRequestsGate() {
  const router = useRouter();
  const pathname = usePathname();
  const { items, loadedAt } = useWaitingRequests();
  const [snoozeUntil, setSnoozeUntil] = React.useState(0);
  const [now, setNow] = React.useState(0);

  React.useEffect(() => {
    const id = requestAnimationFrame(() => setSnoozeUntil(readSnooze()));
    return () => cancelAnimationFrame(id);
  }, []);
  // Each fresh list is checked against the 10 minutes skipped.
  React.useEffect(() => {
    const id = requestAnimationFrame(() => setNow(Date.now()));
    return () => cancelAnimationFrame(id);
  }, [loadedAt]);

  // Come back when the 10 minutes are over.
  React.useEffect(() => {
    if (!snoozeUntil) return;
    const wait = snoozeUntil - Date.now();
    if (wait <= 0) return;
    const id = window.setTimeout(() => setNow(Date.now()), wait + 50);
    return () => window.clearTimeout(id);
  }, [snoozeUntil]);

  const onRequestPage = items.some((w) => pathname?.startsWith(w.path));
  const open = items.length > 0 && now >= snoozeUntil && !onRequestPage;

  function snooze() {
    const until = Date.now() + SNOOZE_MS;
    try {
      window.localStorage.setItem(SNOOZE_KEY, String(until));
    } catch {
      /* storage unavailable: the skip lasts until the page reloads */
    }
    setSnoozeUntil(until);
  }

  function openRequest(w: Waiting) {
    startNavigationProgress();
    router.push(w.path);
  }

  if (!open) return null;
  return (
    <aside
      role="alertdialog"
      aria-labelledby="waiting-title"
      className="fixed right-3 bottom-24 z-40 flex max-h-[70svh] w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-lg border-2 border-warning bg-card shadow-2xl md:top-20 md:right-4 md:bottom-auto"
    >
      <div className="flex items-center gap-3 bg-warning-bg px-4 py-3 text-warning">
        <BellRing className="size-5 shrink-0" aria-hidden="true" />
        <p id="waiting-title" className="font-semibold">
          {items.length === 1 ? t("waiting.title_one") : t("waiting.title_many", { count: items.length })}
        </p>
      </div>
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {items.map((w) => (
          <li key={`${w.table_name}:${w.record_id}:${w.step}`} className="rounded-lg border p-3">
            <p className="text-xs font-semibold text-muted-foreground">{w.request ? w.request.charAt(0).toUpperCase() + w.request.slice(1) : ""}</p>
            <p className="font-semibold leading-snug">{w.summary ?? w.request}</p>
            <p className="text-xs text-muted-foreground">
              {w.requester ? `${w.requester} · ` : ""}
              {t("waiting.since", { date: formatDate(w.since, true) })}
            </p>
            <p className="mt-1.5">
              <span className={cn("status-chip", w.kind === "verify" ? "status-chip-info" : "status-chip-warning")}>{w.step_label}</span>
            </p>
            <Button type="button" className="mt-2 h-10 w-full" onClick={() => openRequest(w)}>
              {t("waiting.open")} <ArrowRight />
            </Button>
          </li>
        ))}
      </ul>
      <div className="border-t p-3">
        <Button type="button" variant="outline" className="h-10 w-full" onClick={snooze}>
          <AlarmClock /> {t("waiting.skip_10")}
        </Button>
      </div>
    </aside>
  );
}
