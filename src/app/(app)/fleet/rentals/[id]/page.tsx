import { notFound, redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/** Links from before: a rental opens in its own list (daily or km). */
export default async function Page({ params }: PageProps<"/fleet/rentals/[id]">) {
  const { id } = await params;
  await requirePermission("fleet.rentals", "view");
  const supabase = await createClient();
  const { data } = await supabase.from("vehicle_rentals").select("method").eq("id", id).maybeSingle();
  if (!data) notFound();
  redirect(`/fleet/rentals/${data.method === "daily" ? "daily" : "km"}/${id}`);
}
