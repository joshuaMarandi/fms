"use client";

import * as React from "react";
import { Timer } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSession } from "@/components/permissions/provider";
import { IDLE_MINUTES, IDLE_MS, IDLE_WARNING_MS, SESSION_START_KEY, SIGNED_OUT_KEY, formatDuration, lastActivity, markActive } from "@/lib/session-idle";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

/** Activity is written at most this often (moving the mouse fires many events). */
const WRITE_EVERY_MS = 5_000;
// Typing, picking a date or an option (input, change), moving between fields (focusin) and clicks all count.
const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll", "input", "change", "focusin", "click"] as const;

function goToLogin() {
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.replace(`/login?idle=1&next=${encodeURIComponent(here)}`);
}

/**
 * In the header: how long the user has been signed in (counting every second). Signs the user out
 * after IDLE_MINUTES without touching anything (in any open tab), with a warning and a countdown in
 * the last minute.
 */
export function SessionTimer() {
  const session = useSession();
  const [elapsed, setElapsed] = React.useState<number | null>(null);
  const [left, setLeft] = React.useState<number | null>(null);
  const signingOut = React.useRef(false);
  const lastWrite = React.useRef(0);

  const signOut = React.useCallback(async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    try {
      localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
    } catch {
      // other tabs find out on their own next check
    }
    try {
      await fetch("/auth/signout", { method: "POST", redirect: "manual" });
    } finally {
      goToLogin();
    }
  }, []);

  // When the session started: the sign in (from the login token), else when this browser signed in.
  const startRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    const t0 = Date.now();
    let s = session.signedInAt ?? null;
    if (!s) {
      const saved = Number(localStorage.getItem(SESSION_START_KEY));
      s = Number.isFinite(saved) && saved > 0 ? saved : t0;
    }
    try {
      localStorage.setItem(SESSION_START_KEY, String(s));
    } catch {
      // not kept: counted from now on the next page
    }
    // A fresh sign in (or no time kept yet) starts the idle count now.
    const last = lastActivity();
    if (last === null || last < s) markActive(t0);
    startRef.current = s;
  }, [session.signedInAt]);

  // Activity anywhere on the page.
  React.useEffect(() => {
    const onActivity = () => {
      if (signingOut.current) return;
      const t1 = Date.now();
      if (t1 - lastWrite.current < WRITE_EVERY_MS) return;
      lastWrite.current = t1;
      markActive(t1);
      setLeft(null);
    };
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, onActivity, { passive: true, capture: true });
    return () => {
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, onActivity, { capture: true });
    };
  }, []);

  // Every second: the clock, and the idle check (also right after waking from sleep).
  React.useEffect(() => {
    const check = () => {
      const t1 = Date.now();
      if (startRef.current !== null) setElapsed(t1 - startRef.current);
      const idle = t1 - (lastActivity() ?? t1);
      if (idle >= IDLE_MS) void signOut();
      else if (idle >= IDLE_MS - IDLE_WARNING_MS) setLeft(Math.ceil((IDLE_MS - idle) / 1000));
      else setLeft(null);
    };
    const first = window.setTimeout(check, 0);
    const timer = window.setInterval(check, 1000);
    const onVisible = () => document.visibilityState === "visible" && check();
    // Signed out in another tab: this one goes to the sign in page too.
    const onStorage = (e: StorageEvent) => {
      if (e.key === SIGNED_OUT_KEY && e.newValue && !signingOut.current) {
        signingOut.current = true;
        goToLogin();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [signOut]);

  const stay = () => {
    lastWrite.current = Date.now();
    markActive(lastWrite.current);
    setLeft(null);
  };

  return (
    <>
      <div
        className={cn(
          "flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs tabular-nums text-muted-foreground",
          left !== null && "border-warning/50 bg-warning-bg/40 text-warning",
        )}
        title={t("session.timer_hint", { minutes: IDLE_MINUTES })}
        aria-label={t("session.timer_label")}
      >
        <Timer className="size-3.5" aria-hidden="true" />
        <span className="hidden lg:inline">{t("session.timer")}</span>
        <span className="font-medium text-foreground" suppressHydrationWarning>
          {elapsed !== null ? formatDuration(elapsed) : "0:00:00"}
        </span>
      </div>
      <AlertDialog open={left !== null}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("session.idle_title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("session.idle_body", { minutes: IDLE_MINUTES, seconds: left ?? 0 })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => void signOut()}>{t("session.sign_out_now")}</AlertDialogCancel>
            <AlertDialogAction onClick={stay}>{t("session.stay")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
