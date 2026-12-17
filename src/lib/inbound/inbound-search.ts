import type { InboundReceive } from "@/types/database";

/** Client-safe inbound list filter. */
export function inboundMatchesSearch(
  receive: InboundReceive,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    (receive.receive_number ?? "").toLowerCase().includes(q) ||
    (receive.po_number ?? "").toLowerCase().includes(q) ||
    (receive.shipment_number ?? "").toLowerCase().includes(q) ||
    (receive.supplier_name ?? "").toLowerCase().includes(q) ||
    (receive.items ?? []).some(
      (item) =>
        (item.sku_code ?? "").toLowerCase().includes(q) ||
        (item.sku_name ?? "").toLowerCase().includes(q),
    )
  );
}
