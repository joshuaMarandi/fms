import { RouteDialog } from "@/components/shell/route-dialog";

/** An earlier record opens in a dialog over the record it was opened from; closing it goes back there. */
export default function PeekDialogLayout({ children }: { children: React.ReactNode }) {
  return <RouteDialog peek>{children}</RouteDialog>;
}
