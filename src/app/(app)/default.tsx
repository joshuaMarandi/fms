import { notFound } from "next/navigation";

/**
 * The app's pages when nothing in this group matches the address. Next.js needs it beside the
 * dialog slot (@modal) so that pages outside the group, such as the sign-in page, still open.
 */
export default function Default() {
  notFound();
}
