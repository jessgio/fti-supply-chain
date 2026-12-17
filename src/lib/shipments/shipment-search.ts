import type { Shipment } from "@/types/database";

/** Client-safe shipment list filter. Matches number, PO, supplier, and SKU. */
export function shipmentMatchesSearch(shipment: Shipment, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (shipment.shipment_number.toLowerCase().includes(q)) return true;

  for (const po of shipment.purchase_orders ?? []) {
    if (po.po_number.toLowerCase().includes(q)) return true;
    if ((po.supplier_name ?? "").toLowerCase().includes(q)) return true;

    for (const item of po.items ?? []) {
      if (item.sku_code.toLowerCase().includes(q)) return true;
      if ((item.sku_name ?? "").toLowerCase().includes(q)) return true;
    }
  }

  return false;
}
