export interface RecordOption {
  id: string;
  label: string;
}

/** Compare pasted shipment and PO text without case, extra spaces, or a leading "PO ". */
export function normalizeRecordQuery(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^po\s+/i, "")
    .toLowerCase();
}

function searchTokens(label: string): string[] {
  const whole = normalizeRecordQuery(label);
  const parts = label
    .split(/[·,|/]+/)
    .map((part) => normalizeRecordQuery(part))
    .filter((part) => part.length > 0);
  return [...new Set([whole, ...parts])];
}

export function recordMatches(option: RecordOption, query: string): boolean {
  const needle = normalizeRecordQuery(query);
  if (!needle) return true;
  return searchTokens(option.label).some((token) => token.includes(needle));
}

/** One option whose label, or a part of it, is exactly the pasted text. */
export function exactRecordMatch(
  options: RecordOption[],
  query: string,
): RecordOption | null {
  const needle = normalizeRecordQuery(query);
  if (!needle) return null;
  const hits = options.filter((option) =>
    searchTokens(option.label).some((token) => token === needle),
  );
  return hits.length === 1 ? hits[0]! : null;
}
