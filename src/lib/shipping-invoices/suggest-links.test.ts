import assert from "node:assert/strict";
import test from "node:test";
import { fillEmptyLink, linkedIds, type ShipmentPoLink } from "@/lib/shipping-invoices/suggest-links";

const links: ShipmentPoLink[] = [
  { shipmentId: "s1", poId: "p1" },
  { shipmentId: "s1", poId: "p1" },
  { shipmentId: "s2", poId: "p1" },
  { shipmentId: "s3", poId: "p2" },
];

test("a purchase order finds the shipments that contain its lines", () => {
  assert.deepEqual(linkedIds(links, "poId", "p1", "shipmentId"), ["s1", "s2"]);
  assert.deepEqual(linkedIds(links, "poId", "p2", "shipmentId"), ["s3"]);
  assert.deepEqual(linkedIds(links, "poId", "missing", "shipmentId"), []);
});

test("a shipment finds its purchase orders", () => {
  assert.deepEqual(linkedIds(links, "shipmentId", "s1", "poId"), ["p1"]);
});

test("an empty field is filled only when there is exactly one match", () => {
  assert.equal(fillEmptyLink({ currentId: "", matches: ["s3"] }), "s3");
  assert.equal(fillEmptyLink({ currentId: "", matches: ["s1", "s2"] }), "");
  assert.equal(fillEmptyLink({ currentId: "", matches: [] }), "");
  assert.equal(fillEmptyLink({ currentId: "kept", matches: ["s3"] }), "kept");
});
