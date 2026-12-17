export interface ReceivedQtyItem {
  po_line_id: string | null;
  received_qty: number | null;
}

export interface ReceivedQtyReceive {
  shipment_id: string | null;
  inbound_receive_items: ReceivedQtyItem[] | ReceivedQtyItem | null;
}

/**
 * Received quantity keyed by shipment id, then PO line id.
 * One pass over every receive, instead of one query per shipment.
 */
export function receivedQtyByShipmentLine(
  receives: ReceivedQtyReceive[],
): Map<string, Map<string, number>> {
  const byShipment = new Map<string, Map<string, number>>();

  for (const receive of receives) {
    if (!receive.shipment_id) continue;
    const items = Array.isArray(receive.inbound_receive_items)
      ? receive.inbound_receive_items
      : receive.inbound_receive_items
        ? [receive.inbound_receive_items]
        : [];

    let lines = byShipment.get(receive.shipment_id);
    if (!lines) {
      lines = new Map();
      byShipment.set(receive.shipment_id, lines);
    }

    for (const item of items) {
      if (!item.po_line_id) continue;
      lines.set(
        item.po_line_id,
        (lines.get(item.po_line_id) ?? 0) + Number(item.received_qty ?? 0),
      );
    }
  }

  return byShipment;
}
