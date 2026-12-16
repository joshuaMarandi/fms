import { redirect } from "next/navigation";

/** A new rental is daily or km based: chosen on the rentals page. */
export default function Page() {
  redirect("/fleet/rentals");
}
