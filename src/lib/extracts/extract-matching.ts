export function normalizeExtractToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

/** SKUs that are the same extract, whether the purchase uses the formula code or its name. */
export function matchExtractSkuIds(
  tokens: string[],
  skus: Array<{ id: string; code: string; name: string }>,
): string[] {
  const wanted = new Set(tokens.map(normalizeExtractToken).filter((token) => token.length > 0));
  if (wanted.size === 0) return [];
  return skus
    .filter(
      (sku) =>
        wanted.has(normalizeExtractToken(sku.code)) ||
        wanted.has(normalizeExtractToken(sku.name)),
    )
    .map((sku) => sku.id);
}
