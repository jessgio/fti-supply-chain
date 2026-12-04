export interface ShipmentPoLink {
  shipmentId: string;
  poId: string;
}

export function linkedIds(
  links: ShipmentPoLink[],
  from: "shipmentId" | "poId",
  id: string,
  to: "shipmentId" | "poId",
): string[] {
  if (!id) return [];
  const found = new Set<string>();
  for (const link of links) {
    if (link[from] === id && link[to]) found.add(link[to]);
  }
  return [...found];
}

/** Fill the empty side only when the other side has exactly one match. */
export function fillEmptyLink(input: {
  currentId: string;
  matches: string[];
}): string {
  if (input.currentId) return input.currentId;
  return input.matches.length === 1 ? input.matches[0]! : "";
}
