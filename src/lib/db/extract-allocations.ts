import type { SupabaseClient } from "@supabase/supabase-js";
import { matchExtractSkuIds } from "@/lib/extracts/extract-matching";

export interface ExtractBatchEditor {
  extracts: Array<{
    extractId: string;
    name: string;
    itemNo: string;
    kgPerUnit: number;
    source: "fti" | "manufacturer" | null;
    inferredFti: boolean;
  }>;
  lots: Array<{
    key: string;
    poLineId: string | null;
    historicalPurchaseId: string | null;
    extractId: string;
    label: string;
    historical: boolean;
    receivedKg: number;
    allocatedKg: number;
    unitCost: number;
    currency: string;
  }>;
  allocations: Array<{
    id: string;
    extractPoLineId: string | null;
    historicalPurchaseId: string | null;
    kg: number;
  }>;
}

export async function listExtractBatchEditor(
  supabase: SupabaseClient,
  fgPoLineId: string,
): Promise<ExtractBatchEditor> {
  const { data: line, error: lineError } = await supabase
    .from("purchase_order_lines")
    .select("id, sku_id, po_id")
    .eq("id", fgPoLineId)
    .maybeSingle();
  if (lineError) throw lineError;
  if (!line) return { extracts: [], lots: [], allocations: [] };

  const { data: formulaRows, error: formulaError } = await supabase
    .from("product_extract_formulas")
    .select("extract_id, extract_kg_per_unit, effective_from, extracts(item_no, description)")
    .eq("product_sku_id", line.sku_id);
  if (formulaError) throw formulaError;

  const extractIds = [
    ...new Set((formulaRows ?? []).map((row) => String(row.extract_id))),
  ];
  const [codes, names, sourcing, allocations, notes, skus] = await Promise.all([
    extractIds.length
      ? supabase
          .from("extract_codes")
          .select("extract_id, item_code, extract_name")
          .in("extract_id", extractIds)
      : Promise.resolve({ data: [], error: null }),
    extractIds.length
      ? supabase
          .from("extract_item_name_mappings")
          .select("extract_id, manufacturer_name")
          .in("extract_id", extractIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("fg_extract_sourcing")
      .select("extract_id, source")
      .eq("fg_po_line_id", fgPoLineId),
    supabase
      .from("extract_batch_allocations")
      .select("id, extract_po_line_id, kg")
      .eq("fg_po_line_id", fgPoLineId),
    supabase
      .from("extract_inbound_delivery_notes")
      .select("extract_inbound_delivery_note_lines(item_code, extract_name)")
      .eq("po_id", line.po_id),
    supabase.from("skus").select("id, sku_code, name").eq("is_extract", true),
  ]);
  for (const result of [codes, names, sourcing, allocations, notes, skus]) {
    if (result.error) throw result.error;
  }

  const extraTokens = new Map<string, string[]>();
  for (const row of codes.data ?? []) {
    const id = String(row.extract_id);
    extraTokens.set(id, [...(extraTokens.get(id) ?? []), String(row.item_code ?? ""), String(row.extract_name ?? "")]);
  }
  for (const row of names.data ?? []) {
    const id = String(row.extract_id);
    extraTokens.set(id, [...(extraTokens.get(id) ?? []), String(row.manufacturer_name ?? "")]);
  }
  const skuList = (skus.data ?? []).map((sku) => ({
    id: String(sku.id),
    code: String(sku.sku_code ?? ""),
    name: String(sku.name ?? ""),
  }));

  const deliveryTokens = new Set(
    (notes.data ?? [])
      .flatMap((note) => note.extract_inbound_delivery_note_lines ?? [])
      .flatMap((item) => [item.item_code ?? "", item.extract_name ?? ""])
      .map((token) => token.trim().toLowerCase().replace(/\s+/g, " "))
      .filter(Boolean),
  );
  const sourceByExtract = new Map(
    (sourcing.data ?? []).map((row) => [String(row.extract_id), String(row.source)]),
  );

  const latest = new Map<string, { kg: number; from: string; itemNo: string; name: string; tokens: string[] }>();
  for (const row of formulaRows ?? []) {
    const extract = Array.isArray(row.extracts) ? row.extracts[0] : row.extracts;
    const extractId = String(row.extract_id);
    const from = String(row.effective_from ?? "2000-01-01");
    const current = latest.get(extractId);
    if (current && from < current.from) continue;
    const tokens = [
      extract?.item_no ?? "",
      extract?.description ?? "",
      ...(extraTokens.get(extractId) ?? []),
    ];
    latest.set(extractId, {
      kg: Number(row.extract_kg_per_unit),
      from,
      itemNo: extract?.item_no ?? "",
      name: extract?.description || extract?.item_no || "Extract",
      tokens,
    });
  }

  const skuIdsByExtract = new Map<string, string[]>();
  const extracts = [...latest.entries()].map(([extractId, formula]) => {
    const skuIds = matchExtractSkuIds(formula.tokens, skuList);
    skuIdsByExtract.set(extractId, skuIds);
    const chosen = sourceByExtract.get(extractId);
    const source: "fti" | "manufacturer" | null =
      chosen === "manufacturer" ? "manufacturer" : chosen === "fti" ? "fti" : null;
    const inferredFti = formula.tokens.some((token) =>
      deliveryTokens.has(token.trim().toLowerCase().replace(/\s+/g, " ")),
    );
    return {
      extractId,
      name: formula.name,
      itemNo: formula.itemNo,
      kgPerUnit: formula.kg,
      source,
      inferredFti,
    };
  });

  const purchaseSkuIds = [...new Set([...skuIdsByExtract.values()].flat())];
  let lots: ExtractBatchEditor["lots"] = [];
  if (purchaseSkuIds.length > 0) {
    const { data: lotRows, error: lotError } = await supabase
      .from("purchase_order_lines")
      .select(
        "id, sku_id, qty_received, unit_cost, purchase_orders(po_number, currency), po_receipts(qty_received)",
      )
      .in("sku_id", purchaseSkuIds);
    if (lotError) throw lotError;
    const lotIds = (lotRows ?? []).map((row) => row.id);
    const usedResult = lotIds.length
      ? await supabase
          .from("extract_batch_allocations")
          .select("extract_po_line_id, kg")
          .in("extract_po_line_id", lotIds)
      : { data: [], error: null };
    if (usedResult.error) throw usedResult.error;
    const usedRows = usedResult.data;
    const used = new Map<string, number>();
    for (const row of usedRows ?? []) {
      const id = String(row.extract_po_line_id);
      used.set(id, (used.get(id) ?? 0) + Number(row.kg));
    }
    lots = (lotRows ?? []).flatMap((row) => {
      const received = (row.po_receipts ?? []).reduce(
        (sum, receipt) => sum + Number(receipt.qty_received ?? 0),
        0,
      );
      if (!(received > 0)) return [];
      const extractId =
        [...skuIdsByExtract.entries()].find(([, ids]) => ids.includes(String(row.sku_id)))?.[0] ??
        "";
      const po = Array.isArray(row.purchase_orders) ? row.purchase_orders[0] : row.purchase_orders;
      return [
        {
          key: String(row.id),
          poLineId: String(row.id),
          historicalPurchaseId: null,
          extractId,
          label: po?.po_number ?? "",
          historical: false,
          receivedKg: received,
          allocatedKg: used.get(String(row.id)) ?? 0,
          unitCost: Number(row.unit_cost ?? 0),
          currency: po?.currency ?? "IDR",
        },
      ];
    });
  }

  const { data: historicalRows, error: historicalError } = await supabase
    .from("historical_extract_purchases")
    .select("id, extract_id, supplier_name, purchased_on, kg, amount, currency, exchange_rate")
    .in("extract_id", extractIds.length > 0 ? extractIds : ["00000000-0000-0000-0000-000000000000"]);
  if (historicalError && !/does not exist|schema cache/i.test(historicalError.message)) {
    throw historicalError;
  }
  const historicalIds = (historicalRows ?? []).map((row) => String(row.id));
  const historicalUsedResult = historicalIds.length
    ? await supabase
        .from("extract_batch_allocations")
        .select("historical_extract_purchase_id, kg")
        .in("historical_extract_purchase_id", historicalIds)
    : { data: [], error: null };
  if (historicalUsedResult.error && !/does not exist|schema cache/i.test(historicalUsedResult.error.message)) {
    throw historicalUsedResult.error;
  }
  const historicalUsed = new Map<string, number>();
  for (const row of historicalUsedResult.data ?? []) {
    const id = String(row.historical_extract_purchase_id ?? "");
    if (!id) continue;
    historicalUsed.set(id, (historicalUsed.get(id) ?? 0) + Number(row.kg));
  }
  for (const row of historicalRows ?? []) {
    const id = String(row.id);
    const rate = row.currency === "IDR" || row.exchange_rate == null ? 1 : Number(row.exchange_rate);
    const idr = Number(row.amount) * (Number.isFinite(rate) && rate > 0 ? rate : 0);
    lots.push({
      key: `hist:${id}`,
      poLineId: null,
      historicalPurchaseId: id,
      extractId: String(row.extract_id),
      label: `Historical · ${row.supplier_name} · ${String(row.purchased_on).slice(0, 10)}`,
      historical: true,
      receivedKg: Number(row.kg),
      allocatedKg: historicalUsed.get(id) ?? 0,
      unitCost: Number(row.kg) > 0 ? idr / Number(row.kg) : 0,
      currency: "IDR",
    });
  }

  const mappedAllocations = (allocations.data ?? []).map((row) => ({
    id: String(row.id),
    extractPoLineId: row.extract_po_line_id ? String(row.extract_po_line_id) : null,
    historicalPurchaseId: null as string | null,
    kg: Number(row.kg),
  }));
  if (mappedAllocations.length > 0) {
    const historicalLinks = await supabase
      .from("extract_batch_allocations")
      .select("id, historical_extract_purchase_id")
      .in(
        "id",
        mappedAllocations.map((row) => row.id),
      );
    if (!historicalLinks.error) {
      const byId = new Map(
        (historicalLinks.data ?? []).map((row) => [
          String(row.id),
          row.historical_extract_purchase_id ? String(row.historical_extract_purchase_id) : null,
        ]),
      );
      for (const allocation of mappedAllocations) {
        allocation.historicalPurchaseId = byId.get(allocation.id) ?? null;
      }
    }
  }

  return {
    extracts,
    lots,
    allocations: mappedAllocations,
  };
}

export async function saveExtractSourcing(
  supabase: SupabaseClient,
  input: { fgPoLineId: string; extractId: string; source: "fti" | "manufacturer" | "" },
): Promise<void> {
  if (!input.source) {
    const { error } = await supabase
      .from("fg_extract_sourcing")
      .delete()
      .eq("fg_po_line_id", input.fgPoLineId)
      .eq("extract_id", input.extractId);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from("fg_extract_sourcing").upsert(
    {
      fg_po_line_id: input.fgPoLineId,
      extract_id: input.extractId,
      source: input.source,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "fg_po_line_id,extract_id" },
  );
  if (error) throw error;
}

export async function saveExtractAllocation(
  supabase: SupabaseClient,
  input: {
    fgPoLineId: string;
    extractPoLineId?: string | null;
    historicalPurchaseId?: string | null;
    kg: number;
  },
): Promise<void> {
  if (!(input.kg > 0)) throw new Error("Enter the kilograms to allocate.");
  const poLineId = input.extractPoLineId || null;
  const historicalId = input.historicalPurchaseId || null;
  if (!poLineId && !historicalId) throw new Error("Choose an extract purchase.");
  let query = supabase
    .from("extract_batch_allocations")
    .select("id")
    .eq("fg_po_line_id", input.fgPoLineId);
  query = poLineId
    ? query.eq("extract_po_line_id", poLineId)
    : query.eq("historical_extract_purchase_id", historicalId!);
  const { data: existing, error: existingError } = await query.maybeSingle();
  if (existingError) throw existingError;
  if (existing) {
    const { error } = await supabase
      .from("extract_batch_allocations")
      .update({ kg: input.kg, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from("extract_batch_allocations").insert({
    fg_po_line_id: input.fgPoLineId,
    extract_po_line_id: poLineId,
    historical_extract_purchase_id: historicalId,
    kg: input.kg,
  });
  if (error) throw error;
}

export async function deleteExtractAllocation(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { error } = await supabase.from("extract_batch_allocations").delete().eq("id", id);
  if (error) throw error;
}
