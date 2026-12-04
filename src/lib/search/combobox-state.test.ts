import assert from "node:assert/strict";
import test from "node:test";
import {
  comboboxBlur,
  comboboxClear,
  comboboxResults,
  comboboxText,
  comboboxType,
  type ComboboxState,
} from "@/lib/search/combobox-state";

const shipments = [{ id: "ship", label: "SH-SEA-KH9-20260701-001" }];
const orders = [{ id: "po", label: "FTI-14-09062026" }];

function idle(selectedId = ""): ComboboxState {
  return { query: null, selectedId, open: false };
}

test("typing stays in the field and does not snap back to the selected record", () => {
  const started = comboboxType(idle("ship"), shipments, "S", true);
  assert.equal(comboboxText(started, shipments), "S");
  assert.equal(started.selectedId, "");
  assert.equal(started.open, true);

  const pasted = comboboxType(started, shipments, "SH-SEA", true);
  assert.equal(comboboxText(pasted, shipments), "SH-SEA");
  assert.notEqual(comboboxText(pasted, shipments), shipments[0]!.label);
});

test("an exact shipment or PO number selects that record", () => {
  const shipment = comboboxType(
    idle(),
    shipments,
    "  sh-sea-kh9-20260701-001  ",
    true,
  );
  assert.equal(shipment.selectedId, "ship");
  assert.equal(comboboxText(shipment, shipments), "SH-SEA-KH9-20260701-001");
  assert.equal(shipment.open, false);

  const order = comboboxType(idle(), orders, "PO  FTI-14-09062026", true);
  assert.equal(order.selectedId, "po");
  assert.equal(comboboxText(order, orders), "FTI-14-09062026");
});

test("a shared shipment number does not auto-select one of several lines", () => {
  const lines = [
    { id: "jar", label: "SH-SEA-KH9-20260701-001 · JAR" },
    { id: "pump", label: "SH-SEA-KH9-20260701-001 · PUMP" },
  ];
  const next = comboboxType(idle(), lines, "SH-SEA-KH9-20260701-001", false);
  assert.equal(next.selectedId, "");
  assert.equal(comboboxText(next, lines), "SH-SEA-KH9-20260701-001");
});

test("leaving a partial number keeps the text and clears the saved record", () => {
  const typed = comboboxType(idle("ship"), shipments, "SH-SEA", true);
  const left = comboboxBlur(typed, shipments, true);
  assert.equal(comboboxText(left, shipments), "SH-SEA");
  assert.equal(left.selectedId, "");
  assert.equal(left.open, false);
});

test("clearing empties the field and the saved record", () => {
  const cleared = comboboxClear(true, "ship");
  assert.equal(cleared.selectedId, "");
  assert.equal(comboboxText(cleared, shipments), "");
});

test("an empty field suggests the linked records but a typed number searches every record", () => {
  const options = [
    { id: "s1", label: "SH-1" },
    { id: "s2", label: "SH-2" },
    { id: "s3", label: "SH-OTHER" },
  ];
  assert.deepEqual(
    comboboxResults(idle(), options, ["s1", "s2"]).map((option) => option.id),
    ["s1", "s2"],
  );
  const typed = comboboxType(idle(), options, "OTHER", true);
  assert.deepEqual(
    comboboxResults(typed, options, ["s1", "s2"]).map((option) => option.id),
    ["s3"],
  );
});
