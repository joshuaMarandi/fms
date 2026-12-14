import { ModuleRecordPage } from "@/components/modules/module-record-page";

export default async function Page({ params }: PageProps<"/administration/shift-handover/[id]">) {
  const { id } = await params;
  return <ModuleRecordPage moduleKey="expenses.admin.shift_handover" id={id} />;
}
