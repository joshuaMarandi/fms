"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Maximize2, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VehicleChat, type ChatGroup } from "@/components/modules/vehicle-chat";
import { useCan, usePermissions } from "@/components/permissions/provider";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const POLL_MS = 30000;
/** The pages that show the chat button: trip requests (the list and each request). */
const SHOWN_ON = ["/daily-use/trip-requests"];

/**
 * The vehicle chat as a floating button on the trip request pages: it shows the unread messages and
 * opens the chat in a side panel, so a vehicle can be requested (or answered) without leaving the page.
 */
export function ChatLauncher() {
  const pathname = usePathname();
  const editing = useSearchParams()?.get("edit") === "1";
  const can = useCan();
  const { session } = usePermissions();
  // Not over a form being filled in (on a phone its Save bar is at the bottom of the screen).
  const shown =
    SHOWN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`)) && !pathname.endsWith("/new") && !editing && can("daily_use.trip_requests.chat", "view");
  const [open, setOpen] = React.useState(false);
  const [groups, setGroups] = React.useState<ChatGroup[] | null>(null);

  const load = React.useCallback(async () => {
    const { data } = await createClient().rpc("chat_my_groups");
    if (data) setGroups(data as ChatGroup[]);
  }, []);

  React.useEffect(() => {
    if (!shown) return;
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !open) void load();
    }, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [shown, open, load]);

  if (!shown || !groups?.length) return null;
  const unread = groups.reduce((n, g) => n + g.unread, 0);
  // Opens on the group with something new, else the latest.
  const start = groups.find((g) => g.unread > 0) ?? groups[0]!;

  return (
    <>
      <Button
        type="button"
        size="icon"
        onClick={() => setOpen(true)}
        className={cn("fixed right-4 z-40 size-14 rounded-full shadow-lg md:right-6 md:bottom-6", session.isDriverOnly ? "bottom-24" : "bottom-4")}
        aria-label={unread ? t("chat.open_unread", { count: unread }) : t("chat.open")}
        title={t("chat.open")}
      >
        <MessagesSquare className="size-6" />
        {unread > 0 ? (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-semibold text-white tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>
      <Sheet
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) void load();
        }}
      >
        <SheetContent side="right" className="flex w-full flex-col gap-3 p-4 sm:max-w-lg">
          <SheetHeader className="flex-row items-start justify-between gap-2 p-0 pr-8">
            <div className="space-y-1">
              <SheetTitle>{t("chat.title")}</SheetTitle>
              <SheetDescription>{t("chat.panel_hint")}</SheetDescription>
            </div>
            <Button asChild variant="ghost" size="icon" className="size-8 shrink-0" title={t("chat.full_page")}>
              <Link href={`/daily-use/chat?group=${start.id}`} onClick={() => setOpen(false)} aria-label={t("chat.full_page")}>
                <Maximize2 />
              </Link>
            </Button>
          </SheetHeader>
          {open ? <VehicleChat compact userId={session.userId} groups={groups} groupId={start.id} /> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
