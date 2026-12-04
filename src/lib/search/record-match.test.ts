import assert from "node:assert/strict";
import test from "node:test";
import { exactRecordMatch, recordMatches } from "@/lib/search/record-match";

test("paste matches a shipment or PO ignoring case, spaces, and the PO prefix", () => {
  const shipments = [{ id: "ship", label: "SH-SEA-KH9-20260701-001" }];
  const orders = [{ id: "po", label: "PO FTI-14-09062026" }];
  assert.equal(exactRecordMatch(shipments, "  sh-sea-kh9-20260701-001  ")?.id, "ship");
  assert.equal(exactRecordMatch(orders, "PO  FTI-14-09062026")?.id, "po");
  assert.equal(exactRecordMatch(orders, "fti-14-09062026")?.id, "po");
  assert.equal(exactRecordMatch(orders, "nope"), null);
  const lines = [
    { id: "jar", label: "SH-SEA-KH9-20260701-001 · JAR" },
    { id: "pump", label: "SH-SEA-KH9-20260701-001 · PUMP" },
  ];
  assert.equal(exactRecordMatch(lines, "SH-SEA-KH9-20260701-001"), null);
  assert.equal(recordMatches(lines[0]!, "kh9"), true);
});
