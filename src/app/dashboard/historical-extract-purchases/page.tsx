import { HistoricalExtractPurchasesManager } from "@/components/historical-extracts/historical-extract-purchases-manager";
import { getCurrentProfile, isSupplyChainWriter } from "@/lib/auth";

export default async function HistoricalExtractPurchasesPage() {
  const profile = await getCurrentProfile();
  return <HistoricalExtractPurchasesManager canWrite={isSupplyChainWriter(profile?.role)} />;
}
