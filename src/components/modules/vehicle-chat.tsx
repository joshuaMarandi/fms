"use client";

import * as React from "react";
import Link from "next/link";
import { Car, MessagesSquare, SendHorizontal, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SchemaForm } from "@/components/patterns/schema-form";
import { StatusChip } from "@/components/patterns/status-chip";
import { RouteDialogContext } from "@/components/shell/route-dialog";
import { useCan } from "@/components/permissions/provider";
import { createClient } from "@/lib/supabase/client";
import { callRpc } from "@/lib/data/records";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

export type ChatGroup = { id: string; name: string; department: string | null; members: number; last_body: string | null; last_kind: string | null; last_author: string | null; last_at: string | null; unread: number };
export type ChatPerson = { id: string; full_name: string; responsible: boolean };
export type ChatMessage = {
  id: string;
  author_id: string | null;
  author_name: string;
  kind: "text" | "request" | "status";
  body: string;
  vehicle_request_id: string | null;
  meta: Record<string, string | number | null>;
  created_at: string;
};

const POLL_MS = 10000;
const MAX = 2000;
const SELECT = "id, author_id, author_name, kind, body, vehicle_request_id, meta, created_at";
const TRIPS = "daily_use.trip_requests";

const time = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 5) : "");
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/**
 * The vehicle chat: the groups on the left, the open group's messages on the right. "Request a vehicle"
 * opens the trip request form; the saved request is submitted and shows in the group as a card. New
 * messages show without reloading (checked every few seconds while the page is open).
 */
export function VehicleChat({
  userId,
  groups: initialGroups,
  groupId: initialGroupId,
  initial,
  people: initialPeople,
  compact = false,
}: {
  userId: string;
  groups: ChatGroup[];
  groupId: string | null;
  /** The open group's messages and members when the page loaded them; otherwise they load here. */
  initial?: ChatMessage[];
  people?: ChatPerson[];
  /** In the floating chat panel: one column, the groups in a list above the messages. */
  compact?: boolean;
}) {
  const can = useCan();
  const [groups, setGroups] = React.useState(initialGroups);
  const [groupId, setGroupId] = React.useState(initialGroupId);
  const [messages, setMessages] = React.useState<ChatMessage[]>(initial ?? []);
  const [people, setPeople] = React.useState<ChatPerson[]>(initialPeople ?? []);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [requesting, setRequesting] = React.useState(false);
  const listRef = React.useRef<HTMLDivElement>(null);
  const group = groups.find((g) => g.id === groupId) ?? null;
  const canRequest = can(TRIPS, "create");
  const canApprove = can(TRIPS, "approve");

  // The group whose messages are shown (a reply for another group, after a switch, is dropped).
  const loadedFor = React.useRef(initial ? initialGroupId : null);
  const load = React.useCallback(async () => {
    const supabase = createClient();
    const [{ data: rows }, { data: list }] = await Promise.all([
      groupId ? supabase.from("chat_messages").select(SELECT).eq("group_id", groupId).order("created_at", { ascending: false }).limit(300) : Promise.resolve({ data: null }),
      supabase.rpc("chat_my_groups"),
    ]);
    if (rows && loadedFor.current === groupId) {
      const next = (rows as ChatMessage[]).reverse();
      setMessages((prev) => {
        // Messages that came in while the group is open are read.
        if (groupId && next.length && next[next.length - 1]!.id !== prev[prev.length - 1]?.id) void supabase.rpc("chat_mark_read", { p_group: groupId });
        return next;
      });
    }
    if (list) setGroups((list as ChatGroup[]).map((g) => (g.id === groupId ? { ...g, unread: 0 } : g)));
  }, [groupId]);

  // Another group chosen (or nothing loaded yet): its messages and members, and it is read.
  React.useEffect(() => {
    if (!groupId || loadedFor.current === groupId) return;
    loadedFor.current = groupId;
    const supabase = createClient();
    void Promise.all([load(), supabase.rpc("chat_group_people", { p_group: groupId }), supabase.rpc("chat_mark_read", { p_group: groupId })]).then(([, { data }]) => {
      if (loadedFor.current === groupId) setPeople((data ?? []) as ChatPerson[]);
    });
  }, [groupId, load]);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // Newest message in view.
  React.useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || busy || !groupId) return;
    setBusy(true);
    const { error } = await createClient().from("chat_messages").insert({ group_id: groupId, author_id: userId, body });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setText("");
    await load();
  }

  // The trip request is saved by the form; then it is submitted and posted to the group.
  async function requested(requestId: string) {
    setRequesting(false);
    if (!groupId) return;
    const res = await callRpc("chat_request_vehicle", { p_group: groupId, p_request: requestId }, ["/daily-use/trip-requests"]);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(t("chat.request_sent"));
    await load();
  }
  const dialogCtx = React.useMemo(() => ({ close: () => setRequesting(false) }), []);

  if (!groups.length) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">{t("chat.no_groups")}</CardContent>
      </Card>
    );
  }

  const choose = (id: string) => {
    setMessages([]);
    setPeople([]);
    setGroupId(id);
  };

  return (
    <div className={cn(compact ? "flex h-full min-h-0 flex-col gap-3" : "grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]")}>
      {compact ? (
        groups.length > 1 ? (
          <Select value={groupId ?? undefined} onValueChange={choose}>
            <SelectTrigger className="w-full" aria-label={t("chat.groups")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                  {g.unread > 0 && g.id !== groupId ? ` (${g.unread})` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null
      ) : (
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3">
            <CardTitle className="text-sm">{t("chat.groups")}</CardTitle>
          </CardHeader>
          <nav aria-label={t("chat.groups")} className="max-h-[70svh] overflow-y-auto p-1.5">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => choose(g.id)}
                aria-current={g.id === groupId ? "true" : undefined}
                className={cn("flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted", g.id === groupId && "bg-muted")}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{g.name}</span>
                    {g.last_at ? <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{formatDate(g.last_at)}</span> : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{preview(g)}</p>
                </div>
                {g.unread > 0 && g.id !== groupId ? <Badge className="mt-0.5 h-5 min-w-5 justify-center px-1.5 tabular-nums">{g.unread}</Badge> : null}
              </button>
            ))}
          </nav>
        </Card>
      )}

      <Card className={cn("gap-0 py-0", compact && "min-h-0 flex-1")}>
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b py-3">
          <CardTitle className="flex min-w-0 items-center gap-2 text-base">
            <MessagesSquare className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{group?.name}</span>
          </CardTitle>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm">
                <Users /> {t("chat.members", { count: people.length })}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72">
              <p className="mb-2 text-xs text-muted-foreground">{t("chat.members_hint")}</p>
              <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
                {people.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{p.full_name}</span>
                    {p.responsible ? <Badge variant="secondary">{t("chat.responsible")}</Badge> : null}
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        </CardHeader>
        <CardContent className={cn("space-y-3 p-3 md:p-4", compact && "flex min-h-0 flex-1 flex-col")}>
          <div ref={listRef} className={cn("space-y-3 overflow-y-auto pr-1", compact ? "min-h-0 flex-1" : "h-[55svh]")} role="log" aria-live="polite" aria-label={group?.name}>
            {messages.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{t("chat.empty")}</p> : null}
            {messages.map((m, i) => {
              if (m.kind === "status") return <StatusLine key={m.id} m={m} />;
              const mine = m.author_id === userId;
              const prev = messages[i - 1];
              const sameAuthor = !!prev && prev.kind !== "status" && prev.author_id === m.author_id;
              return (
                <div key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
                  {!sameAuthor ? <span className="mb-1 px-1 text-xs font-medium text-muted-foreground">{mine ? t("chat.you") : m.author_name}</span> : null}
                  {m.kind === "request" ? (
                    <RequestCard m={m} canOpen={mine || canApprove} />
                  ) : (
                    <div className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-muted/60")}>{m.body}</div>
                  )}
                  <span className="mt-0.5 px-1 text-[11px] text-muted-foreground tabular-nums">{formatDate(m.created_at, true)}</span>
                </div>
              );
            })}
          </div>
          <form onSubmit={send} className="flex items-end gap-2">
            {canRequest ? (
              <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => setRequesting(true)}>
                <Car /> <span className="hidden sm:inline">{t("chat.request_vehicle")}</span>
              </Button>
            ) : null}
            <label htmlFor="chat-text" className="sr-only">
              {t("chat.placeholder")}
            </label>
            <Textarea
              id="chat-text"
              value={text}
              maxLength={MAX}
              rows={2}
              placeholder={t("chat.placeholder")}
              className="min-h-11 resize-none"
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
        </CardContent>
      </Card>

      <Dialog open={requesting} onOpenChange={setRequesting}>
        <DialogContent
          className="@container/dialog flex max-h-[94svh] w-[96vw] max-w-[96vw] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(96vw,72rem)]"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <div className="border-b p-4 pr-12 md:px-6">
            <DialogTitle>{t("chat.request_vehicle")}</DialogTitle>
            <DialogDescription>{t("chat.request_hint", { group: group?.name ?? "" })}</DialogDescription>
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

function preview(g: ChatGroup): string {
  if (!g.last_kind) return t("chat.no_messages");
  if (g.last_kind === "request") return t("chat.preview_request", { name: g.last_author ?? "" });
  if (g.last_kind === "status") return t("chat.preview_status");
  return `${g.last_author ? `${g.last_author}: ` : ""}${g.last_body ?? ""}`;
}

/** A trip request made in the chat: what was asked and where it stands. */
function RequestCard({ m, canOpen }: { m: ChatMessage; canOpen: boolean }) {
  const x = m.meta;
  const status = str(x.status) || "submitted";
  const dates = [formatDate(str(x.date_needed)), x.date_to ? formatDate(str(x.date_to)) : ""].filter(Boolean).join(" - ");
  const hours = [time(x.time_from), time(x.time_to)].filter(Boolean).join(" - ");
  const rows: [string, string][] = [
    [t("daily_use.trips.requester"), str(x.requester_name)],
    [t("daily_use.trips.type"), x.trip_type ? t(`daily_use.trips.type.${x.trip_type}`) : ""],
    [t("daily_use.trips.destination"), str(x.destination)],
    [t("chat.when"), [dates, hours].filter(Boolean).join(", ")],
    [t("daily_use.trips.occupants"), str(x.occupants)],
    [t("daily_use.trips.purpose"), m.body],
  ];
  return (
    <div className="w-full max-w-md rounded-xl border bg-card p-3 text-sm shadow-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium">
          <Car className="size-4 text-muted-foreground" aria-hidden="true" /> {t("chat.vehicle_request")}
        </span>
        <StatusChip status={status} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </React.Fragment>
          ))}
      </dl>
      {canOpen && m.vehicle_request_id ? (
        <div className="mt-2 flex justify-end">
          <Button asChild variant="link" size="sm" className="h-auto p-0">
            <Link href={`/daily-use/trip-requests/${m.vehicle_request_id}`}>{t("common.open")}</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** What happened to a request made in the chat, as a line across the thread. */
function StatusLine({ m }: { m: ChatMessage }) {
  const x = m.meta;
  const trip = t("chat.status.trip", { name: str(x.requester_name), destination: str(x.destination) });
  const by = m.author_name ? t("chat.status.by", { name: m.author_name }) : "";
  let what: React.ReactNode;
  if (x.status === "assigned") what = t("chat.status.assigned", { vehicle: str(x.vehicle), driver: [str(x.driver), x.driver_phone ? `(${x.driver_phone})` : ""].filter(Boolean).join(" ") });
  else if (x.status === "rejected") what = `${t("status.rejected")}${m.body ? `: ${m.body}` : ""}`;
  else what = <StatusChip status={str(x.status)} className="align-middle" />;
  return (
    <div className="flex flex-col items-center gap-1 py-1 text-center">
      <p className="max-w-[90%] rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{trip}</span> {what} {by}
      </p>
      <span className="text-[11px] text-muted-foreground tabular-nums">{formatDate(m.created_at, true)}</span>
    </div>
  );
}
