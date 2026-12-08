import { notFound } from "next/navigation";
import { ModuleRecordPage } from "@/components/modules/module-record-page";
import { MODULES } from "@/modules/registry";

/**
 * One earlier record, read only, opened from a history list inside another record (for example a
 * person's other vehicle requests). Inside the app it opens in a dialog over that record; closing it
 * goes back there. Opened from a link or after a refresh, it is a page of its own.
 */
export default async function Page({ params }: PageProps<"/peek/[module]/[id]">) {
  const { module, id } = await params;
  const key = decodeURIComponent(module);
  if (!MODULES.some((m) => m.key === key) || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  return <ModuleRecordPage moduleKey={key} id={id} peek />;
}
