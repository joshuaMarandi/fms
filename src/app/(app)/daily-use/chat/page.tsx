import { PageHeader } from "@/components/shell/page-header";
import { VehicleChat, type ChatGroup, type ChatMessage, type ChatPerson } from "@/components/modules/vehicle-chat";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { t } from "@/i18n";

/** Vehicle chat: a group per department where vehicles are requested and the responsible people answer. */
export default async function Page({ searchParams }: PageProps<"/daily-use/chat">) {
  const session = await requirePermission("daily_use.trip_requests.chat", "view");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: groupRows } = await supabase.rpc("chat_my_groups");
  const groups = (groupRows ?? []) as ChatGroup[];
  const wanted = typeof sp.group === "string" ? sp.group : null;
  const group = groups.find((g) => g.id === wanted) ?? groups[0] ?? null;

  let messages: ChatMessage[] = [];
  let people: ChatPerson[] = [];
  if (group) {
    const [{ data: rows }, { data: members }] = await Promise.all([
      supabase.from("chat_messages").select("id, author_id, author_name, kind, body, vehicle_request_id, meta, created_at").eq("group_id", group.id).order("created_at", { ascending: false }).limit(300),
      supabase.rpc("chat_group_people", { p_group: group.id }),
      // Opening the group reads it.
      supabase.rpc("chat_mark_read", { p_group: group.id }),
    ]);
    messages = ((rows ?? []) as ChatMessage[]).reverse();
    people = (members ?? []) as ChatPerson[];
  }

  return (
    <>
      <PageHeader title={t("chat.title")} description={t("chat.description")} />
      <VehicleChat key={group?.id ?? "none"} userId={session.userId} groups={groups} groupId={group?.id ?? null} initial={messages} people={people} />
    </>
  );
}
