import { notFound } from "next/navigation";
import { getAdminUser } from "@/lib/admin";
import { NewYearCampaignAdmin } from "@/components/admin/NewYearCampaignAdmin";

export const dynamic = "force-dynamic";
export const metadata = { title: "New Year feedback campaign · Orbit" };

export default async function NewYearFeedbackCampaignPage() {
  if (!(await getAdminUser())) notFound();
  return <NewYearCampaignAdmin />;
}
