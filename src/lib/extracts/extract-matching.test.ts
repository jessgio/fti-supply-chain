import assert from "node:assert/strict";
import test from "node:test";
import { matchExtractSkuIds } from "@/lib/extracts/extract-matching";

test("a purchase under the Cosmax code matches a formula that also knows the trade name", () => {
  const ids = matchExtractSkuIds(
    ["6045758", "OPE0121"],
    [
      { id: "ope", code: "6045758", name: "OPE0121" },
      { id: "other", code: "SYTENOL A (BAKUCHIOL)", name: "SYTENOL A (BAKUCHIOL)" },
    ],
  );
  assert.deepEqual(ids, ["ope"]);
});

test("extra spaces in an extract name still match the purchase SKU", () => {
  const ids = matchExtractSkuIds(
    ["Berto Extract  Green  Coffee  01 OA"],
    [{ id: "coffee", code: "6048923", name: "Berto Extract Green Coffee 01 OA" }],
  );
  assert.deepEqual(ids, ["coffee"]);
});
