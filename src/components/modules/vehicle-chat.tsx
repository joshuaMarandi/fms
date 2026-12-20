"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Car, ExternalLink, MessagesSquare, Search, SendHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SchemaForm } from "@/components/patterns/schema-form";
import { StatusChip } from "@/components/patterns/status-chip";
import { RouteDialogContext } from "@/components/shell/route-dialog";
import { useCan } from "@/components/permissions/provider";
import { createClient } from "@/lib/supabase/client";
import { callRpc } from "@/lib/data/records";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

/** A trip in the list (chat_my_trips). */
export type ChatTrip = {
  id: string;
  requester_name: string | null;
  destination: string | null;
  trip_type: string | null;
  date_needed: string | null;
  date_to: string | null;
  time_from: string | null;
  status: string;
  requested_at: string | null;
  last_body: string | null;
  last_kind: string | null;
  last_author: string | null;
  last_meta: Record<string, string | null> | null;
  last_at: string | null;
  unread: number;
};
export type ChatMessage = {
  id: string;
  author_id: string | null;
  author_name: string;
  kind: "text" | "status";
  body: string;
  meta: Record<string, string | null>;
  created_at: string;
};
type Assignment = { driver: { full_name: string; phone: string | null } | null; vehicle: { registration: string } | null };
type TripDetail = {
  id: string;
  requester_id: string | null;
  created_by: string | null;
  requester_name: string | null;
  requester_phone: string | null;
  trip_type: string | null;
  date_needed: string | null;
  date_to: string | null;
  time_from: string | null;
  time_to: string | null;
  occupants: number | null;
  destination: string | null;
  purpose: string | null;
  status: string;
  assignment: Assignment | Assignment[] | null;
};

const MESSAGES_POLL_MS = 8000;
const TRIPS_POLL_MS = 20000;
const MAX = 2000;
const TRIPS = "daily_use.trip_requests";
const FILTERS = ["", "submitted", "approved", "rejected"] as const;
const DETAIL =
  "id, requester_id, created_by, requester_name, requester_phone, trip_type, date_needed, date_to, time_from, time_to, occupants, destination, purpose, status, assignment:vehicle_assignments(driver:drivers(full_name, phone), vehicle:vehicles(registration))";

const hhmm = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 5) : "");
const tripTitle = (x: { requester_name: string | null; destination: string | null }) => [x.requester_name, x.destination].filter(Boolean).join(" → ");
const tripDates = (x: { date_needed: string | null; date_to: string | null }) => [formatDate(x.date_needed), x.date_to ? formatDate(x.date_to) : ""].filter(Boolean).join(" - ");

/**
 * The vehicle chat: every trip request is a chat. The trips the person may see are listed (newest
 * activity first); opening one shows its chat. "Request a vehicle" fills the trip request form and opens
 * the new trip's chat. On a phone (and in the side panel) the list and the chat take turns.
 */
export function VehicleChat({
  userId,
  initialTrips,
  initialTripId = null,
  compact = false,
}: {
  userId: string;
  initialTrips?: ChatTrip[];
  /** The trip whose chat opens first (for example the trip request being looked at). */
  initialTripId?: string | null;
  /** In the side panel: the list and the chat take turns at every width. */
  compact?: boolean;
}) {
  const can = useCan();
  const [trips, setTrips] = React.useState<ChatTrip[] | null>(initialTrips ?? null);
  const [search, setSearch] = React.useState("");
  const [filter, setFilter] = React.useState<(typeof FILTERS)[number]>("");
  const [tripId, setTripId] = React.useState<string | null>(initialTripId);
  const [requesting, setRequesting] = React.useState(false);
  const canRequest = can(TRIPS, "create");
  const preloaded = React.useRef(!!initialTrips);

  const loadTrips = React.useCallback(async () => {
    const { data, error } = await createClient().rpc("chat_my_trips", { p_search: search.trim() || null, p_status: filter || null, p_limit: 150 });
    if (!error) setTrips((data ?? []) as ChatTrip[]);
  }, [search, filter]);

  // The list follows the search (once typing stops) and the filter, and refreshes while open.
  React.useEffect(() => {
    const wait = preloaded.current ? TRIPS_POLL_MS : 300;
    preloaded.current = false;
    const first = window.setTimeout(() => void loadTrips(), wait);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadTrips();
    }, TRIPS_POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [loadTrips]);

  const open = (id: string | null) => {
    setTripId(id);
    // On the chat page the address names the open trip (a link to it, or a refresh, opens it again).
    if (!compact) window.history.replaceState(null, "", id ? `?trip=${id}` : window.location.pathname);
    if (id) setTrips((list) => list?.map((x) => (x.id === id ? { ...x, unread: 0 } : x)) ?? list);
  };

  // The trip request is saved by the form; then it is submitted and its chat opens.
  async function requested(requestId: string) {
    setRequesting(false);
    const res = await callRpc("chat_request_vehicle", { p_request: requestId }, ["/daily-use/trip-requests"]);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("chat.request_sent"));
    open(requestId);
    await loadTrips();
  }
  const dialogCtx = React.useMemo(() => ({ close: () => setRequesting(false) }), []);

  return (
    <div
      className={cn(
        "flex min-h-0 overflow-hidden rounded-xl border bg-card",
        compact ? "h-full" : "h-[calc(100svh-11rem)] min-h-[26rem] md:h-[calc(100svh-13rem)] lg:grid lg:grid-cols-[22rem_minmax(0,1fr)]",
      )}
    >
      {/* The trips */}
      <section aria-label={t("chat.trips")} className={cn("min-h-0 w-full flex-col lg:border-r", tripId ? "hidden" : "flex", !compact && "lg:flex")}>
        <div className="space-y-2 border-b p-3">
          {canRequest ? (
            <Button className="w-full" onClick={() => setRequesting(true)}>
              <Car /> {t("chat.request_vehicle")}
            </Button>
          ) : null}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("chat.search")} aria-label={t("chat.search")} className="pl-8" />
          </div>
          <div className="-mx-1 flex gap-1 overflow-x-auto px-1" role="group" aria-label={t("common.status")}>
            {FILTERS.map((f) => (
              <Button
                key={f || "all"}
                type="button"
                size="sm"
                variant={filter === f ? "secondary" : "ghost"}
                className="h-8 shrink-0 px-2.5 text-xs"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f ? t(`status.${f}`) : t("common.all")}
              </Button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
          {trips === null ? <li className="py-10 text-center text-sm text-muted-foreground">{t("common.loading")}</li> : null}
          {trips?.length === 0 ? <li className="py-10 text-center text-sm text-muted-foreground">{t("chat.no_trips")}</li> : null}
          {trips?.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => open(x.id)}
                aria-current={x.id === tripId ? "true" : undefined}
                className={cn("flex w-full items-start gap-2 rounded-lg px-2.5 py-2.5 text-left hover:bg-muted", x.id === tripId && "bg-muted")}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium">{tripTitle(x) || t("chat.trip")}</span>
                    <span className="shrink-0 text-[12.5px] text-muted-foreground tabular-nums">{formatDate(x.last_at ?? x.requested_at)}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate">
                      {tripDates(x)}
                      {x.time_from ? `, ${hhmm(x.time_from)}` : ""}
                    </span>
                    <StatusChip status={x.status} className="ml-auto shrink-0" />
                  </div>
                  <div className="flex items-center gap-2">
                    <p className={cn("min-w-0 flex-1 truncate text-xs", x.unread ? "font-medium text-foreground" : "text-muted-foreground")}>{preview(x)}</p>
                    {x.unread > 0 ? <Badge className="h-5 min-w-5 shrink-0 justify-center px-1.5 tabular-nums">{x.unread}</Badge> : null}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* The chat of the trip chosen */}
      <section aria-label={t("chat.title")} className={cn("min-h-0 w-full min-w-0 flex-col", tripId ? "flex" : "hidden", !compact && "lg:flex")}>
        {tripId ? (
          <TripThread key={tripId} tripId={tripId} userId={userId} compact={compact} onBack={() => open(null)} onSent={loadTrips} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
            <MessagesSquare className="size-8" aria-hidden="true" />
            {t("chat.choose_trip")}
          </div>
        )}
      </section>

      <Dialog open={requesting} onOpenChange={setRequesting}>
        <DialogContent
          className="@container/dialog flex max-h-[94svh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(96vw,72rem)]"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <div className="border-b p-4 pr-12 md:px-6">
            <DialogTitle>{t("chat.request_vehicle")}</DialogTitle>
            <DialogDescription>{t("chat.request_hint")}</DialogDescription>
          </div>
          <div className="route-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 md:p-6">
            {requesting ? (
              <RouteDialogContext.Provider value={dialogCtx}>
                <SchemaForm schemaKey={TRIPS} onSaved={requested} submitLabel={t("chat.send_request")} revalidate={["/daily-use/trip-requests"]} />
              </RouteDialogContext.Provider>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function preview(x: ChatTrip): string {
  if (!x.last_kind) return t("chat.no_messages");
  if (x.last_kind === "status") return statusText(x.last_meta ?? {}, x.last_body ?? "");
  return `${x.last_author ? `${x.last_author}: ` : ""}${x.last_body ?? ""}`;
}

function statusText(meta: Record<string, string | null>, body: string): string {
  if (meta.status === "assigned") return t("chat.status.assigned", { vehicle: meta.vehicle ?? "", driver: [meta.driver, meta.driver_phone ? `(${meta.driver_phone})` : ""].filter(Boolean).join(" ") });
  const s = t(`status.${meta.status ?? ""}`);
  return meta.status === "rejected" && body ? `${s}: ${body}` : s;
}

/** One trip's chat: what was asked, the messages and the box to write in. */
function TripThread({ tripId, userId, compact, onBack, onSent }: { tripId: string; userId: string; compact: boolean; onBack: () => void; onSent: () => void }) {
  const can = useCan();
  const [trip, setTrip] = React.useState<TripDetail | null>(null);
  const [messages, setMessages] = React.useState<ChatMessage[] | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const listRef = React.useRef<HTMLDivElement>(null);
  const lastId = React.useRef<string | null>(null);

  const load = React.useCallback(async () => {
    const supabase = createClient();
    const [{ data: detail }, { data: rows }] = await Promise.all([
      supabase.from("vehicle_requests").select(DETAIL).eq("id", tripId).maybeSingle(),
      supabase.from("chat_messages").select("id, author_id, author_name, kind, body, meta, created_at").eq("vehicle_request_id", tripId).order("created_at", { ascending: false }).limit(300),
    ]);
    if (!detail) {
      setMissing(true);
      return;
    }
    setTrip(detail as unknown as TripDetail);
    const next = ((rows ?? []) as ChatMessage[]).reverse();
    setMessages(next);
    // Opening the chat, and new messages while it is open, read it.
    const newest = next[next.length - 1]?.id ?? "";
    if (newest !== lastId.current) {
      lastId.current = newest;
      void supabase.rpc("chat_mark_read", { p_request: tripId });
    }
  }, [tripId]);

  React.useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, MESSAGES_POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [load]);

  // Newest message in view.
  React.useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages?.length, trip?.id]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    const { error } = await createClient().from("chat_messages").insert({ vehicle_request_id: tripId, author_id: userId, body });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setText("");
    await load();
    onSent();
  }

  const assignment = Array.isArray(trip?.assignment) ? trip?.assignment[0] : trip?.assignment;
  const canOpen = !!trip && (can(TRIPS, "approve") || userId === trip.requester_id || userId === trip.created_by);
  const driver = assignment?.driver ? `${assignment.driver.full_name}${assignment.driver.phone ? ` (${assignment.driver.phone})` : ""}` : "";
  const facts: [string, string][] = trip
    ? [
        [t("daily_use.trips.type"), trip.trip_type ? t(`daily_use.trips.type.${trip.trip_type}`) : ""],
        [t("chat.when"), [tripDates(trip), (trip.trip_type === "long" ? [] : [hhmm(trip.time_from), hhmm(trip.time_to)]).filter(Boolean).join(" - ")].filter(Boolean).join(", ")],
        [t("daily_use.trips.occupants"), trip.occupants ? String(trip.occupants) : ""],
        [t("chat.vehicle_driver"), [assignment?.vehicle?.registration, driver].filter(Boolean).join(", ")],
        [t("daily_use.trips.purpose"), trip.purpose ?? ""],
      ]
    : [];

  return (
    <>
      <header className="flex items-center gap-1.5 border-b p-2 md:gap-2 md:p-3">
        <Button type="button" variant="ghost" size="icon" className={cn("shrink-0", !compact && "lg:hidden")} onClick={onBack} aria-label={t("chat.back_to_trips")}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{trip ? tripTitle(trip) : t("chat.trip")}</p>
          {trip ? (
            <p className="truncate text-xs text-muted-foreground">
              {tripDates(trip)}
              {trip.requester_phone ? ` · ${trip.requester_phone}` : ""}
            </p>
          ) : null}
        </div>
        {trip ? <StatusChip status={trip.status} className="shrink-0" /> : null}
        {canOpen ? (
          <Button asChild variant="ghost" size="icon" className="shrink-0" title={t("chat.open_request")}>
            <Link href={`/daily-use/trip-requests/${tripId}`} aria-label={t("chat.open_request")}>
              <ExternalLink />
            </Link>
          </Button>
        ) : null}
      </header>

      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 md:p-4" role="log" aria-live="polite" aria-label={t("chat.title")}>
        {missing ? <p className="py-10 text-center text-sm text-muted-foreground">{t("chat.trip_missing")}</p> : null}
        {!trip && !missing ? <p className="py-10 text-center text-sm text-muted-foreground">{t("common.loading")}</p> : null}
        {trip ? (
          <div className="mx-auto w-full max-w-xl rounded-xl border bg-muted/40 p-3 text-sm">
            <p className="mb-2 flex items-center gap-1.5 font-medium">
              <Car className="size-4 text-muted-foreground" aria-hidden="true" /> {t("chat.vehicle_request")}
            </p>
            <dl className="grid grid-cols-1 gap-x-3 sm:grid-cols-[auto_1fr] sm:gap-y-1">
              {facts
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <React.Fragment key={k}>
                    <dt className="text-xs text-muted-foreground sm:text-sm">{k}</dt>
                    <dd className="mb-1.5 break-words sm:mb-0">{v}</dd>
                  </React.Fragment>
                ))}
            </dl>
          </div>
        ) : null}
        {trip && messages?.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">{t("chat.empty")}</p> : null}
        {messages?.map((m, i) => {
          if (m.kind === "status") {
            return (
              <div key={m.id} className="flex flex-col items-center gap-0.5 py-1 text-center">
                <p className="max-w-[92%] rounded-2xl bg-muted px-3 py-1 text-xs text-muted-foreground">
                  {statusText(m.meta, m.body)}
                  {m.author_name ? ` · ${m.author_name}` : ""}
                </p>
                <span className="text-[12.5px] text-muted-foreground tabular-nums">{formatDate(m.created_at, true)}</span>
              </div>
            );
          }
          const mine = m.author_id === userId;
          const prev = messages[i - 1];
          const sameAuthor = !!prev && prev.kind === "text" && prev.author_id === m.author_id;
          return (
            <div key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
              {!sameAuthor ? <span className="mb-1 px-1 text-xs font-medium text-muted-foreground">{mine ? t("chat.you") : m.author_name}</span> : null}
              <div className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-muted/60")}>
                {m.body}
              </div>
              <span className="mt-0.5 px-1 text-[12.5px] text-muted-foreground tabular-nums">{formatDate(m.created_at, true)}</span>
            </div>
          );
        })}
      </div>

      {trip ? (
        <form onSubmit={send} className="flex items-end gap-2 border-t p-2 md:p-3">
          <label htmlFor={`chat-${tripId}`} className="sr-only">
            {t("chat.placeholder")}
          </label>
          <Textarea
            id={`chat-${tripId}`}
            value={text}
            maxLength={MAX}
            rows={1}
            placeholder={t("chat.placeholder")}
            className="max-h-32 min-h-11 resize-none"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift + Enter starts a new line.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <Button type="submit" size="icon" className="size-11 shrink-0" disabled={busy || !text.trim()} aria-label={t("chat.send")}>
            <SendHorizontal />
          </Button>
        </form>
      ) : null}
    </>
  );
}
