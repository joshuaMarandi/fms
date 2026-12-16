"use client";

import * as React from "react";
import { MessagesSquare, SendHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createClient } from "@/lib/supabase/client";
import { cn, formatDate } from "@/lib/utils";
import { t } from "@/i18n";

export type ChatMessage = { id: string; author_id: string; author_name: string; body: string; created_at: string };

const POLL_MS = 10000;
const MAX = 2000;

/**
 * The message thread of a trip request: the requester, the fleet managers and the driver given the trip
 * write here. New messages show without reloading (checked every few seconds while the page is open).
 */
export function TripChat({ requestId, userId, initial, readOnly }: { requestId: string; userId: string; initial: ChatMessage[]; readOnly?: boolean }) {
  const [messages, setMessages] = React.useState<ChatMessage[]>(initial);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const listRef = React.useRef<HTMLDivElement>(null);

  const load = React.useCallback(async () => {
    const { data, error } = await createClient()
      .from("request_messages")
      .select("id, author_id, author_name, body, created_at")
      .eq("vehicle_request_id", requestId)
      .order("created_at")
      .limit(500);
    if (!error && data) setMessages(data as ChatMessage[]);
  }, [requestId]);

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
    if (!body || busy) return;
    setBusy(true);
    const { error } = await createClient().from("request_messages").insert({ vehicle_request_id: requestId, author_id: userId, body });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setText("");
    await load();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessagesSquare className="size-4" aria-hidden="true" /> {t("trip_chat.title")}
        </CardTitle>
        <CardDescription>{t("trip_chat.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div ref={listRef} className="max-h-96 space-y-3 overflow-y-auto pr-1" role="log" aria-live="polite" aria-label={t("trip_chat.title")}>
          {messages.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{t("trip_chat.empty")}</p> : null}
          {messages.map((m, i) => {
            const mine = m.author_id === userId;
            const sameAuthor = i > 0 && messages[i - 1]!.author_id === m.author_id;
            return (
              <div key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
                {!sameAuthor ? <span className="mb-1 px-1 text-xs font-medium text-muted-foreground">{mine ? t("trip_chat.you") : m.author_name}</span> : null}
                <div className={cn("max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words", mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-muted/60")}>{m.body}</div>
                <span className="mt-0.5 px-1 text-[11px] text-muted-foreground tabular-nums">{formatDate(m.created_at, true)}</span>
              </div>
            );
          })}
        </div>
        {!readOnly ? (
          <form onSubmit={send} className="flex items-end gap-2">
            <label htmlFor={`chat-${requestId}`} className="sr-only">
              {t("trip_chat.placeholder")}
            </label>
            <Textarea
              id={`chat-${requestId}`}
              value={text}
              maxLength={MAX}
              rows={2}
              placeholder={t("trip_chat.placeholder")}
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
            <Button type="submit" size="icon" className="size-11 shrink-0" disabled={busy || !text.trim()} aria-label={t("trip_chat.send")}>
              <SendHorizontal />
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}
