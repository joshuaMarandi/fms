import { ModuleRecordPage } from "@/components/modules/module-record-page";

export default async function Page({ params }: PageProps<"/fleet/rentals/[id]">) {
  const { id } = await params;
  return <ModuleRecordPage moduleKey="fleet.rentals" id={id} />;
}
