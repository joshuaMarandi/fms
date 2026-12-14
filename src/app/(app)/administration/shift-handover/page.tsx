import { ModuleListPage } from "@/components/modules/module-list-page";

export default async function Page({ searchParams }: PageProps<"/administration/shift-handover">) {
  const sp = await searchParams;
  return <ModuleListPage moduleKey="expenses.admin.shift_handover" searchParams={sp} />;
}
