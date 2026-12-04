import { ShippingInvoicesManager } from "@/components/shipping-invoices/shipping-invoices-manager";
import { getCurrentProfile, isSupplyChainWriter } from "@/lib/auth";

export default async function ShippingInvoicesPage() {
  const profile = await getCurrentProfile();
  return <ShippingInvoicesManager canWrite={isSupplyChainWriter(profile?.role)} />;
}