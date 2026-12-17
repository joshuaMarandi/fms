import { PageHeader } from "@/components/shell/page-header";
import { VehicleChat, type ChatTrip } from "@/components/modules/vehicle-chat";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/i18n";

/** Vehicle chat: every trip request is a chat; the list of trips on one side, the chat on the other. */
export default async function Page({ searchParams }: PageProps<"/daily-use/chat">) {
  const session = await requirePermission("daily_use.trip_requests.chat", "view");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.rpc("chat_my_trips", { p_search: null, p_status: null, p_limit: 150 });
  const trip = typeof sp.trip === "string" && /^[0-9a-f-]{36}$/i.test(sp.trip) ? sp.trip : null;

  return (
    <>
      <PageHeader title={t("chat.title")} description={t("chat.description")} />
      <VehicleChat userId={session.userId} initialTrips={(data ?? []) as ChatTrip[]} initialTripId={trip} />
    </>
  );
}
