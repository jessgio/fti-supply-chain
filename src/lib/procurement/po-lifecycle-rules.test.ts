import assert from "node:assert/strict";
import test from "node:test";
import {
  derivePoDisplayStatus,
  derivePoStatus,
  type PoLifecycleInput,
} from "./po-lifecycle-rules";

function input(overrides: Partial<PoLifecycleInput> = {}): PoLifecycleInput {
  return {
    status: "received",
    order_date: "2026-08-01",
    expected_date: "2026-08-26",
    created_at: "2026-08-01T00:00:00Z",
    down_payment_pct: 0,
    discount_amount: 0,
    tax_pct: 0,
    pph_pct: 0,
    other_charges: 0,
    currency: "IDR",
    lines: [],
    payments: [],
    shipments: [],
    ...overrides,
  };
}

const remainder = {
  qty_ordered: 20097,
  qty_received: 19747,
  unit_cost: 2400,
  is_closed: false,
};

test("a received PO with an open remainder is in transit", () => {
  const po = input({ lines: [remainder] });
  assert.equal(derivePoStatus(po), "in_transit");
  assert.equal(derivePoDisplayStatus(po), "partially_received");
});

test("a fully received PO stays received", () => {
  const po = input({
    lines: [
      {
        qty_ordered: 19747,
        qty_received: 19747,
        unit_cost: 2400,
        is_closed: true,
      },
    ],
  });
  assert.equal(derivePoStatus(po), "received");
  assert.equal(derivePoDisplayStatus(po), "received");
});
