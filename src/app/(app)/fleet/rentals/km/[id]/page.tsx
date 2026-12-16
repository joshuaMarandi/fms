import { ModuleRecordPage } from "@/components/modules/module-record-page";

export default async function Page({ params }: PageProps<"/fleet/rentals/km/[id]">) {
  const { id } = await params;
  return <ModuleRecordPage moduleKey="fleet.rentals.km" id={id} />;
}
