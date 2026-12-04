import type { SupabaseClient } from "@supabase/supabase-js";

export interface AllocationView {
  id: string;
  qty: number;
  shipment_item_id: string | null;
  shipment_number: string | null;
  packaging_po_line_id: string;
  packaging_po_number: string;
  packaging_sku_code: string;
  packaging_sku_name: string;
  fg_po_line_id: string;
  fg_po_number: string;
  fg_sku_code: string;
  fg_sku_name: string;
  source_qty: number;
  allocated_qty: number;
  buffer_qty: number;
}

export interface AllocationSource {
  shipment_item_id: string | null;
  shipment_id: string | null;
  packaging_po_line_id: string;
  label: string;
  source_qty: number;
  allocated_qty: number;
  buffer_qty: number;
  gross_weight_kg: number | null;
}

export interface AllocationBatch {
  fg_po_line_id: string;
  label: string;
}

interface AllocationRow {
  id: string;
  qty: number;
  shipment_item_id: string | null;
  packaging_po_line_id: string;
  fg_po_line_id: string;
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function friendlyDbError(error: { message?: string; code?: string }): Error {
  const message = error.message ?? "Could not save the allocation.";
  if (message.includes("exceeds the shipped")) {
    return new Error("That quantity is more than the pieces still unallocated on this shipment line.");
  }
  if (message.includes("exceeds the packaging")) {
    return new Error("That quantity is more than the pieces received on this packaging line.");
  }
  if (message.includes("finished-good")) {
    return new Error("Choose a finished-good manufacturing line.");
  }
  if (error.code === "23505") {
    return new Error("This packaging line is already allocated to that run. Edit the quantity instead.");
  }
  return new Error(message);
}

async function allSkus(supabase: SupabaseClient) {
  const rows: Array<{
    id: string;
    sku_code: string;
    name: string | null;
    is_packaging: boolean | null;
    is_extract: boolean | null;
  }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("skus")
      .select("id, sku_code, name, is_packaging, is_extract")
      .order("sku_code")
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function loadContext(supabase: SupabaseClient) {
  const [allocations, shipmentItems, lines, pos, skus, bom] = await Promise.all([
    supabase
      .from("packaging_batch_allocations")
      .select("id, qty, shipment_item_id, packaging_po_line_id, fg_po_line_id"),
    supabase
      .from("shipment_items")
      .select("id, shipment_id, po_line_id, quantity, gross_weight_kg"),
    supabase
      .from("purchase_order_lines")
      .select("id, po_id, sku_id, qty_ordered, qty_received"),
    supabase.from("purchase_orders").select("id, po_number"),
    allSkus(supabase),
    supabase.from("product_packaging").select("product_sku_id, packaging_sku_id"),
  ]);
  for (const result of [allocations, shipmentItems, lines, pos, bom]) {
    if (result.error) throw result.error;
  }
  return {
    allocations: (allocations.data ?? []) as AllocationRow[],
    shipmentItems: shipmentItems.data ?? [],
    lines: lines.data ?? [],
    pos: pos.data ?? [],
    skus,
    bom: bom.data ?? [],
  };
}

export async function listPackagingAllocations(
  supabase: SupabaseClient,
  filter: { shipmentId?: string | null; fgPoLineId?: string | null },
): Promise<{
  allocations: AllocationView[];
  sources: AllocationSource[];
  batches: AllocationBatch[];
}> {
  const ctx = await loadContext(supabase);
  const shipmentById = new Map<string, string>();
  const { data: shipments, error } = await supabase
    .from("shipments")
    .select("id, shipment_number");
  if (error) throw error;
  for (const shipment of shipments ?? []) {
    shipmentById.set(shipment.id, shipment.shipment_number);
  }

  const lineById = new Map(ctx.lines.map((line) => [line.id, line]));
  const poById = new Map(ctx.pos.map((po) => [po.id, po.po_number]));
  const skuById = new Map(ctx.skus.map((sku) => [sku.id, sku]));
  const itemById = new Map(ctx.shipmentItems.map((item) => [item.id, item]));

  const usedByItem = new Map<string, number>();
  const usedByLine = new Map<string, number>();
  for (const row of ctx.allocations) {
    usedByLine.set(row.packaging_po_line_id, (usedByLine.get(row.packaging_po_line_id) ?? 0) + num(row.qty));
    if (row.shipment_item_id) {
      usedByItem.set(row.shipment_item_id, (usedByItem.get(row.shipment_item_id) ?? 0) + num(row.qty));
    }
  }

  function sourceCap(itemId: string | null, poLineId: string): number {
    if (itemId) return num(itemById.get(itemId)?.quantity);
    const line = lineById.get(poLineId);
    if (!line) return 0;
    return num(line.qty_received) > 0 ? num(line.qty_received) : num(line.qty_ordered);
  }

  function sourceUsed(itemId: string | null, poLineId: string): number {
    if (itemId) return usedByItem.get(itemId) ?? 0;
    return usedByLine.get(poLineId) ?? 0;
  }

  const views: AllocationView[] = ctx.allocations.map((row) => {
    const item = row.shipment_item_id ? itemById.get(row.shipment_item_id) : null;
    const packaging = lineById.get(row.packaging_po_line_id);
    const fg = lineById.get(row.fg_po_line_id);
    const packagingSku = packaging ? skuById.get(packaging.sku_id) : null;
    const fgSku = fg ? skuById.get(fg.sku_id) : null;
    const cap = sourceCap(row.shipment_item_id, row.packaging_po_line_id);
    const used = sourceUsed(row.shipment_item_id, row.packaging_po_line_id);
    return {
      id: row.id,
      qty: num(row.qty),
      shipment_item_id: row.shipment_item_id,
      shipment_number: item ? shipmentById.get(item.shipment_id) ?? null : null,
      packaging_po_line_id: row.packaging_po_line_id,
      packaging_po_number: packaging ? poById.get(packaging.po_id) ?? "" : "",
      packaging_sku_code: packagingSku?.sku_code ?? "",
      packaging_sku_name: packagingSku?.name ?? "",
      fg_po_line_id: row.fg_po_line_id,
      fg_po_number: fg ? poById.get(fg.po_id) ?? "" : "",
      fg_sku_code: fgSku?.sku_code ?? "",
      fg_sku_name: fgSku?.name ?? "",
      source_qty: cap,
      allocated_qty: used,
      buffer_qty: cap - used,
    };
  });

  const shipmentItemIds = filter.shipmentId
    ? new Set(
        ctx.shipmentItems
          .filter((item) => item.shipment_id === filter.shipmentId)
          .map((item) => item.id),
      )
    : null;

  const fgSkuId = filter.fgPoLineId
    ? lineById.get(filter.fgPoLineId)?.sku_id ?? null
    : null;
  const recipeSkuIds = new Set(
    ctx.bom
      .filter((row) => row.product_sku_id === fgSkuId)
      .map((row) => row.packaging_sku_id),
  );

  const visible = views.filter((row) => {
    if (shipmentItemIds) return row.shipment_item_id != null && shipmentItemIds.has(row.shipment_item_id);
    if (filter.fgPoLineId) return row.fg_po_line_id === filter.fgPoLineId;
    return true;
  });

  const sources: AllocationSource[] = [];
  for (const item of ctx.shipmentItems) {
    const line = lineById.get(item.po_line_id);
    const sku = line ? skuById.get(line.sku_id) : null;
    if (!sku?.is_packaging) continue;
    if (filter.shipmentId && item.shipment_id !== filter.shipmentId) continue;
    if (filter.fgPoLineId && recipeSkuIds.size > 0 && !recipeSkuIds.has(sku.id)) continue;
    if (filter.fgPoLineId && recipeSkuIds.size === 0) continue;
    const cap = num(item.quantity);
    const used = usedByItem.get(item.id) ?? 0;
    sources.push({
      shipment_item_id: item.id,
      shipment_id: item.shipment_id,
      packaging_po_line_id: item.po_line_id,
      label: `${shipmentById.get(item.shipment_id) ?? "Shipment"} · ${poById.get(line?.po_id ?? "") ?? ""} · ${sku.sku_code}`,
      source_qty: cap,
      allocated_qty: used,
      buffer_qty: cap - used,
      gross_weight_kg:
        item.gross_weight_kg == null ? null : num(item.gross_weight_kg),
    });
  }

  if (!filter.shipmentId) {
    const linesOnShipments = new Set(ctx.shipmentItems.map((item) => item.po_line_id));
    for (const line of ctx.lines) {
      const sku = skuById.get(line.sku_id);
      if (!sku?.is_packaging || linesOnShipments.has(line.id)) continue;
      if (filter.fgPoLineId && recipeSkuIds.size > 0 && !recipeSkuIds.has(sku.id)) continue;
      const cap = num(line.qty_received) > 0 ? num(line.qty_received) : num(line.qty_ordered);
      const used = usedByLine.get(line.id) ?? 0;
      sources.push({
        shipment_item_id: null,
        shipment_id: null,
        packaging_po_line_id: line.id,
        label: `${poById.get(line.po_id) ?? "PO"} · ${sku.sku_code} (not on a shipment)`,
        source_qty: cap,
        allocated_qty: used,
        buffer_qty: cap - used,
        gross_weight_kg: null,
      });
    }
  }

  const batches: AllocationBatch[] = ctx.lines
    .filter((line) => {
      const sku = skuById.get(line.sku_id);
      return sku && !sku.is_packaging && !sku.is_extract;
    })
    .map((line) => {
      const sku = skuById.get(line.sku_id)!;
      return {
        fg_po_line_id: line.id,
        label: `${poById.get(line.po_id) ?? "PO"} · ${sku.sku_code} · received ${num(line.qty_received)}`,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  return { allocations: visible, sources, batches };
}

export async function createPackagingAllocation(
  supabase: SupabaseClient,
  input: {
    shipment_item_id?: string | null;
    packaging_po_line_id?: string | null;
    fg_po_line_id: string;
    qty: number;
  },
): Promise<void> {
  if (!(input.qty > 0)) throw new Error("Quantity must be greater than zero.");
  if (!input.fg_po_line_id) throw new Error("Choose a manufacturing run.");
  if (!input.shipment_item_id && !input.packaging_po_line_id) {
    throw new Error("Choose a packaging shipment line or order line.");
  }
  let packagingPoLineId = input.packaging_po_line_id ?? null;
  if (input.shipment_item_id) {
    const { data, error } = await supabase
      .from("shipment_items")
      .select("po_line_id")
      .eq("id", input.shipment_item_id)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Shipment line not found.");
    packagingPoLineId = data.po_line_id;
  }
  if (!packagingPoLineId) throw new Error("Choose a packaging order line.");
  const { error } = await supabase.from("packaging_batch_allocations").insert({
    shipment_item_id: input.shipment_item_id || null,
    packaging_po_line_id: packagingPoLineId,
    fg_po_line_id: input.fg_po_line_id,
    qty: input.qty,
  });
  if (error) throw friendlyDbError(error);
}

export async function updatePackagingAllocation(
  supabase: SupabaseClient,
  id: string,
  qty: number,
): Promise<void> {
  if (!(qty > 0)) throw new Error("Quantity must be greater than zero.");
  const { error } = await supabase
    .from("packaging_batch_allocations")
    .update({ qty, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw friendlyDbError(error);
}

export async function deletePackagingAllocation(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { error } = await supabase.from("packaging_batch_allocations").delete().eq("id", id);
  if (error) throw friendlyDbError(error);
}
