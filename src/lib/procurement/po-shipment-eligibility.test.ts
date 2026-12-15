import assert from "node:assert/strict";
import test from "node:test";
import {
  canAddShipmentToPurchaseOrder,
  lineIsClosedAfterOrderedQtyChange,
  purchaseOrderHasOpenQty,
} from "./po-shipment-eligibility";

const openLine = {
  qty_ordered: 20097,
  qty_received: 19747,
  is_closed: false,
};

test("a received PO with quantity still open can take another shipment", () => {
  assert.equal(
    canAddShipmentToPurchaseOrder({
      status: "received",
      lines: [openLine],
    }),
    true,
  );
  assert.equal(purchaseOrderHasOpenQty({ lines: [openLine] }), true);
});

test("a fully received PO and a cancelled PO cannot take a shipment", () => {
  assert.equal(
    canAddShipmentToPurchaseOrder({
      status: "received",
      lines: [{ qty_ordered: 100, qty_received: 100, is_closed: true }],
    }),
    false,
  );
  assert.equal(
    canAddShipmentToPurchaseOrder({
      status: "cancelled",
      lines: [openLine],
    }),
    false,
  );
});

test("raising ordered quantity above received reopens a closed line", () => {
  assert.equal(
    lineIsClosedAfterOrderedQtyChange(
      { qty_ordered: 19747, qty_received: 19747, is_closed: true },
      20097,
    ),
    false,
  );
});

test("a short-close stays closed when ordered quantity is unchanged", () => {
  assert.equal(
    lineIsClosedAfterOrderedQtyChange(
      { qty_ordered: 100, qty_received: 80, is_closed: true },
      100,
    ),
    true,
  );
});
