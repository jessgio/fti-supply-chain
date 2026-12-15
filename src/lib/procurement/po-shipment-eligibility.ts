import type { PurchaseOrder, PurchaseOrderLine } from "@/types/database";
import { poLineOpenQty } from "@/lib/procurement/po-totals";

type OpenQtyLine = Pick<
  PurchaseOrderLine,
  "qty_ordered" | "qty_received" | "is_closed"
>;

export function purchaseOrderHasOpenQty(po: {
  lines?: readonly OpenQtyLine[] | null;
}): boolean {
  return (po.lines ?? []).some((line) => poLineOpenQty(line) > 0);
}

/**
 * A received PO can still take a shipment when ordered quantity was raised
 * above what has already been received. Cancelled orders cannot.
 */
export function canAddShipmentToPurchaseOrder(
  po: Pick<PurchaseOrder, "status"> & {
    lines?: readonly OpenQtyLine[] | null;
  },
): boolean {
  if (po.status === "cancelled") return false;
  if (po.status !== "received") return true;
  return purchaseOrderHasOpenQty(po);
}

/**
 * Editing ordered quantity above what was received reopens a closed line so
 * the remainder can be shipped. A short-close stays closed when the ordered
 * quantity itself does not change.
 */
export function lineIsClosedAfterOrderedQtyChange(
  previous: OpenQtyLine,
  nextQtyOrdered: number,
): boolean {
  if (
    nextQtyOrdered !== previous.qty_ordered &&
    nextQtyOrdered > previous.qty_received
  ) {
    return false;
  }
  return previous.is_closed;
}
