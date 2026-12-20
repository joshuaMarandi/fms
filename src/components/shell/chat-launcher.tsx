"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Maximize2, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { VehicleChat, type ChatTrip } from "@/components/modules/vehicle-chat";
import { useCan, usePermissions } from "@/components/permissions/provider";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const POLL_MS = 30000;
const BASE = "/daily-use/trip-requests";
const TRIP_PAGE = /^\/daily-use\/trip-requests\/([0-9a-f-]{36})$/i;

/**
 * The vehicle chat as a floating button on the trip request pages, with the unread messages. It opens
 * the chat in a side panel: on a trip request, that trip's chat; on the list, the list of trips.
 */
export function ChatLauncher() {
  const pathname = usePathname();
  const editing = useSearchParams()?.get("edit") === "1";
  const can = useCan();
  const { session } = usePermissions();
  // Not over a form being filled in (on a phone its Save bar is at the bottom of the screen).
  const shown = (pathname === BASE || pathname.startsWith(`${BASE}/`)) && !pathname.endsWith("/new") && !editing && can("daily_use.trip_requests.chat", "view");
  const tripId = TRIP_PAGE.exec(pathname)?.[1] ?? null;
  const [open, setOpen] = React.useState(false);
  const [unread, setUnread] = React.useState(0);

  const load = React.useCallback(async () => {
    const { data } = await createClient().rpc("chat_my_trips", { p_search: null, p_status: null, p_limit: 150 });
    if (data) setUnread((data as ChatTrip[]).reduce((n, x) => n + x.unread, 0));
  }, []);

  React.useEffect(() => {
    if (!shown || open) return;
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [shown, open, load]);

  if (!shown) return null;
  return (
    <>
      <Button
        type="button"
        size="icon"
        onClick={() => setOpen(true)}
        className={cn("no-print fixed right-4 z-40 size-14 rounded-full shadow-lg md:right-6 md:bottom-6", session.isDriverOnly ? "bottom-24" : "bottom-4")}
        aria-label={unread ? t("chat.open_unread", { count: unread }) : t("chat.open")}
        title={tripId ? t("chat.open_trip") : t("chat.open")}
      >
        <MessagesSquare className="size-6" />
        {unread > 0 ? (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[12.5px] font-semibold text-on-danger tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex h-svh w-full flex-col gap-3 p-3 sm:max-w-md md:p-4">
          <SheetHeader className="flex-row items-start justify-between gap-2 p-0 pr-8">
            <div className="min-w-0 space-y-1">
              <SheetTitle>{t("chat.title")}</SheetTitle>
              <SheetDescription className="hidden sm:block">{t("chat.panel_hint")}</SheetDescription>
            </div>
            <Button asChild variant="ghost" size="icon" className="size-8 shrink-0" title={t("chat.full_page")}>
              <Link href={tripId ? `/daily-use/chat?trip=${tripId}` : "/daily-use/chat"} onClick={() => setOpen(false)} aria-label={t("chat.full_page")}>
                <Maximize2 />
              </Link>
            </Button>
          </SheetHeader>
          <div className="min-h-0 flex-1">{open ? <VehicleChat compact userId={session.userId} initialTripId={tripId} /> : null}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
