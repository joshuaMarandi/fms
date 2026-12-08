import Page from "@/app/(app)/peek/[module]/[id]/page";

type Props = { params: Promise<{ module: string; id: string }> };

/** Opened from a history list inside a record: that earlier record, read only, in a dialog (see the layout). */
export default async function PeekInDialog(props: Props) {
  const render = Page as unknown as (p: Props) => React.ReactNode | Promise<React.ReactNode>;
  return await render(props);
}
