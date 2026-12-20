"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Bell, ClipboardCheck, Inbox, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { startNavigationProgress } from "@/components/shell/navigation-progress";
import { callRpc } from "@/lib/data/records";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

type Item = {
  kind: "request" | "notice";
  id: string;
  table?: string;
  step_label?: string;
  verify?: boolean;
  summary: string | null;
  requester?: string | null;
  body?: string | null;
  at: string;
  path: string;
  is_new: boolean;
};
type Digest = { show: boolean; since: string | null; items: Item[] };
type Show = "all" | "request" | "notice";

/** The waiting vehicle-request gate is open: this pop-up waits until it closes. */
const gateOpen = () => typeof document !== "undefined" && document.documentElement.hasAttribute("data-waiting-gate");

const TABLE_LABEL: Record<string, string> = {
  leave_requests: "attention.table.leave_requests",
  vehicle_requests: "attention.table.vehicle_requests",
  outstation_requests: "attention.table.outstation_requests",
  petty_cash_requests: "attention.table.petty_cash_requests",
  petty_cash_transactions: "attention.table.petty_cash_transactions",
  timesheets: "attention.table.timesheets",
  maintenance_invoices: "attention.table.maintenance_invoices",
  fuel_requests: "attention.table.fuel_requests",
  tyre_requests: "attention.table.tyre_requests",
  wash_requests: "attention.table.wash_requests",
};

/**
 * Once per sign-in: the work waiting for this person (requests at a step they decide, alerts not read),
 * with what came in since their last sign-in marked New, each with a link to it.
 */
export function AttentionDigest() {
  const router = useRouter();
  const [digest, setDigest] = React.useState<Digest | null>(null);
  const [open, setOpen] = React.useState(false);
  const [show, setShow] = React.useState<Show>("all");
  const [q, setQ] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await callRpc<Digest>("my_attention_digest", {});
      if (cancelled || !res.ok || !res.data?.show) return;
      if (!res.data.items?.length) {
        // Nothing waiting: this sign-in is done.
        void callRpc("ack_attention_digest", {});
        return;
      }
      setDigest(res.data);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Open once loaded, after the vehicle-request gate (if any) has closed.
  React.useEffect(() => {
    if (!digest) return;
    const tryOpen = () => {
      if (!gateOpen()) setOpen(true);
    };
    tryOpen();
    window.addEventListener("fms:waiting-gate", tryOpen);
    return () => window.removeEventListener("fms:waiting-gate", tryOpen);
  }, [digest]);

  const items = React.useMemo(() => {
    const all = digest?.items ?? [];
    const needle = q.trim().toLowerCase();
    return all
      .filter((i) => show === "all" || i.kind === show)
      .filter((i) => !needle || [i.summary, i.requester, i.step_label, i.body, i.table ? t(TABLE_LABEL[i.table] ?? "") : ""].some((s) => s?.toLowerCase().includes(needle)))
      .sort((a, b) => Number(b.is_new) - Number(a.is_new) || (a.kind === b.kind ? 0 : a.kind === "request" ? -1 : 1) || b.at.localeCompare(a.at));
  }, [digest, q, show]);

  if (!digest) return null;
  const all = digest.items;
  const counts = { all: all.length, request: all.filter((i) => i.kind === "request").length, notice: all.filter((i) => i.kind === "notice").length };
  const fresh = all.filter((i) => i.is_new).length;

  function close() {
    setOpen(false);
    void callRpc("ack_attention_digest", {});
  }
  function go(i: Item) {
    close();
    startNavigationProgress();
    router.push(i.path);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : close())}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-4 sm:max-w-3xl">
        <DialogHeader>
          <span className="mb-1 flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Inbox className="size-6" aria-hidden="true" />
          </span>
          <DialogTitle className="text-xl">{t("attention.title", { count: all.length })}</DialogTitle>
          <DialogDescription>
            {digest.since ? t("attention.since", { date: formatDate(digest.since, true), count: fresh }) : t("attention.first")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={show} onValueChange={(v) => setShow(v as Show)}>
            <TabsList>
              <TabsTrigger value="all">
                {t("attention.all")} ({counts.all})
              </TabsTrigger>
              <TabsTrigger value="request" disabled={!counts.request}>
                {t("attention.requests")} ({counts.request})
              </TabsTrigger>
              <TabsTrigger value="notice" disabled={!counts.notice}>
                {t("attention.alerts")} ({counts.notice})
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("attention.search")} aria-label={t("attention.search")} className="h-9 pl-8" />
          </div>
        </div>

        <ul className="-mx-1 min-h-0 flex-1 space-y-2 overflow-y-auto px-1">
          {items.length === 0 ? <li className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{t("attention.none_match")}</li> : null}
          {items.map((i) => {
            const Icon = i.kind === "request" ? ClipboardCheck : Bell;
            return (
              <li key={`${i.kind}:${i.id}`} className={cn("flex items-start gap-3 rounded-lg border p-3", i.is_new && "border-primary/50 bg-primary/5")}>
                <span className={cn("mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg", i.kind === "request" ? "bg-warning-bg text-warning" : "bg-muted text-muted-foreground")}>
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {i.is_new ? <Badge className="bg-primary text-primary-foreground">{t("attention.new")}</Badge> : null}
                    {i.table ? <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t(TABLE_LABEL[i.table] ?? "attention.table.request")}</span> : null}
                  </div>
                  <p className="mt-0.5 font-semibold">{i.summary ?? t("attention.table.request")}</p>
                  <p className="text-sm text-muted-foreground">
                    {i.kind === "request" ? (
                      <>
                        {i.requester ? `${i.requester} · ` : ""}
                        {i.step_label ? <span className="font-medium text-foreground">{i.step_label}</span> : null}
                        {` · ${formatDate(i.at, true)}`}
                      </>
                    ) : (
                      <>
                        {i.body ? `${i.body} · ` : ""}
                        {formatDate(i.at, true)}
                      </>
                    )}
                  </p>
                </div>
                <Button type="button" size="sm" variant={i.kind === "request" ? "default" : "view"} className="shrink-0 self-center" onClick={() => go(i)}>
                  {i.kind === "request" ? (i.verify ? t("attention.verify") : t("attention.decide")) : t("attention.open")} <ArrowRight />
                </Button>
              </li>
            );
          })}
        </ul>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            {t("attention.later")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
