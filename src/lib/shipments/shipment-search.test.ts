import assert from "node:assert/strict";
import test from "node:test";
import { shipmentMatchesSearch } from "./shipment-search";
import type { Shipment } from "@/types/database";

function shipment(overrides: Partial<Shipment> = {}): Shipment {
  return {
    id: "s1",
    shipment_number: "SH-100",
    shipment_type: "sea",
    status: "planned",
    estimated_departure_date: "2026-06-01",
    transit_days: 21,
    delay_days: 0,
    expected_delivery_date: "2026-06-22",
    notes: null,
    purchase_orders: [
      {
        id: "po1",
        po_number: "PO-9",
        supplier_name: "Island Supply",
        items: [
          {
            id: "i1",
            po_line_id: "l1",
            po_id: "po1",
            po_number: "PO-9",
            sku_id: "sku1",
            sku_code: "FG-1",
            sku_name: "Reef Oil",
            quantity: 10,
            qty_ordered: 10,
          },
        ],
      },
    ],
    ...overrides,
  };
}

test("blank search keeps every shipment", () => {
  assert.equal(shipmentMatchesSearch(shipment(), "  "), true);
});

test("search matches shipment number, PO, supplier, and SKU", () => {
  const row = shipment();
  assert.equal(shipmentMatchesSearch(row, "sh-100"), true);
  assert.equal(shipmentMatchesSearch(row, "po-9"), true);
  assert.equal(shipmentMatchesSearch(row, "island"), true);
  assert.equal(shipmentMatchesSearch(row, "reef"), true);
  assert.equal(shipmentMatchesSearch(row, "missing"), false);
});
