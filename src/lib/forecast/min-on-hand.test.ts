import assert from "node:assert/strict";
import test from "node:test";
import { minOnHandByMonthFromJson } from "./service";

test("min on-hand json keeps the monthly minimums the forecast already used", () => {
  const mins = minOnHandByMonthFromJson({
    "FG-1": { "2026-06": 12, "2026-08": 0 },
    "FG-2": { "2026-07": -3 },
  });

  assert.equal(mins.get("FG-1")?.get("2026-06"), 12);
  assert.equal(mins.get("FG-1")?.get("2026-08"), 0);
  assert.equal(mins.get("FG-1")?.has("2026-07"), false);
  assert.equal(mins.get("FG-2")?.get("2026-07"), -3);
});

test("min on-hand json accepts a string payload and ignores empty input", () => {
  const mins = minOnHandByMonthFromJson('{"FG-1":{"2026-09":4}}');
  assert.equal(mins.get("FG-1")?.get("2026-09"), 4);
  assert.equal(minOnHandByMonthFromJson(null).size, 0);
  assert.equal(minOnHandByMonthFromJson([]).size, 0);
});
