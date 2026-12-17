import assert from "node:assert/strict";
import test from "node:test";
import { receivedQtyByShipmentLine } from "./received-qty";

test("received quantity is summed once per shipment and line", () => {
  const totals = receivedQtyByShipmentLine([
    {
      shipment_id: "s1",
      inbound_receive_items: [
        { po_line_id: "l1", received_qty: 2 },
        { po_line_id: "l2", received_qty: 1 },
      ],
    },
    {
      shipment_id: "s1",
      inbound_receive_items: { po_line_id: "l1", received_qty: 3 },
    },
    {
      shipment_id: null,
      inbound_receive_items: [{ po_line_id: "l1", received_qty: 9 }],
    },
  ]);

  assert.equal(totals.get("s1")?.get("l1"), 5);
  assert.equal(totals.get("s1")?.get("l2"), 1);
  assert.equal(totals.has("null"), false);
});
