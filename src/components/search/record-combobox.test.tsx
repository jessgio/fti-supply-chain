import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RecordCombobox } from "@/components/search/record-combobox";

test("shipment and PO fields render as text inputs you can type into", () => {
  const html = renderToStaticMarkup(
    <RecordCombobox
      options={[{ id: "ship", label: "SH-SEA-KH9-20260701-001" }]}
      value=""
      onChange={() => {}}
      placeholder="Paste a shipment number"
    />,
  );
  assert.match(html, /<input[^>]*type="text"/);
  assert.match(html, /placeholder="Paste a shipment number"/);
  assert.doesNotMatch(html, /<input[^>]*\sdisabled[\s=>]/);
  assert.doesNotMatch(html, /<input[^>]*\sreadOnly/);
  assert.doesNotMatch(html, /<input[^>]*\sreadonly/);
  assert.doesNotMatch(html, /<select/);
  assert.doesNotMatch(html, /role="listbox"/);
});
