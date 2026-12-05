import type { SupabaseClient } from "@supabase/supabase-js";
import { matchExtractSkuIds } from "@/lib/extracts/extract-matching";
import {
  buildLandedCosts,
  type LandedWorld,
  type ProductLandedCost,
} from "@/lib/landed-cost/calculate";
import {
  billableLineQty,
  computePoInvoiceTotals,
} from "@/lib/procurement/po-totals";
import type { PurchaseOrderLine } from "@/types/database";

const IGNORED_SHIPPING_STATUS = new Set(["REJECTED", "CANCELED", "DELETED"]);

async function fetchAll(
  supabase: SupabaseClient,
  table: string,
  select: string,
  orderColumn: string,
): Promise<Record<string, unknown>[]> {
  const pageSize = 1000;
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select(select)
      .order(orderColumn)
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as unknown as Record<string, unknown>[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function missingSchema(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  return /does not exist|schema cache|effective_from/i.test(message);
}

async function fetchExtractAllocations(
  supabase: SupabaseClient,
): Promise<Record<string, unknown>[]> {
  try {
    return await fetchAll(
      supabase,
      "extract_batch_allocations",
      "fg_po_line_id, extract_po_line_id, historical_extract_purchase_id, kg",
      "created_at",
    );
  } catch (error) {
    if (!missingSchema(error)) throw error;
    return fetchAll(
      supabase,
      "extract_batch_allocations",
      "fg_po_line_id, extract_po_line_id, kg",
      "created_at",
    );
  }
}

async function fetchFormulas(supabase: SupabaseClient): Promise<Record<string, unknown>[]> {
  try {
    return await fetchAll(
      supabase,
      "product_extract_formulas",
      "product_sku_id, extract_id, extract_kg_per_unit, effective_from, extracts(item_no, description)",
      "product_sku_id",
    );
  } catch (error) {
    if (!missingSchema(error)) throw error;
    return fetchAll(
      supabase,
      "product_extract_formulas",
      "product_sku_id, extract_id, extract_kg_per_unit, extracts(item_no, description)",
      "product_sku_id",
    );
  }
}

async function fetchOptional(
  supabase: SupabaseClient,
  table: string,
  select: string,
  orderColumn: string,
): Promise<Record<string, unknown>[]> {
  try {
    return await fetchAll(supabase, table, select, orderColumn);
  } catch (error) {
    if (missingSchema(error)) return [];
    throw error;
  }
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function embedded<T>(value: T | T[] | null | undefined): T | null {
  if (value == null) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export async function loadLandedCosts(
  supabase: SupabaseClient,
): Promise<ProductLandedCost[]> {
  const [skuRows, bomRows, formulaRows, poRows, shipmentRows, invoiceRows, secondaryNotes, primaryNotes, allocationRows] =
    await Promise.all([
      fetchAll(
        supabase,
        "skus",
        "id, sku_code, name, is_packaging, is_extract",
        "sku_code",
      ),
      fetchAll(
        supabase,
        "product_packaging",
        "product_sku_id, packaging_sku_id, qty_per_unit",
        "product_sku_id",
      ),
      fetchFormulas(supabase),
      fetchAll(
        supabase,
        "purchase_orders",
        "id, po_number, order_date, currency, status, discount_amount, tax_pct, pph_pct, other_charges, surveyor_amount, surveyor_currency, surveyor_exchange_rate, suppliers(name), purchase_order_lines(id, sku_id, qty_ordered, qty_received, is_closed, unit_cost, po_receipts(received_date, qty_received)), po_payments(amount, currency, exchange_rate, tax_withholding)",
        "po_number",
      ),
      fetchAll(
        supabase,
        "shipments",
        "id, shipment_number, shipment_type, expected_delivery_date, shipment_items(id, po_line_id, quantity, gross_weight_kg), shipment_lark_submissions(invoice_kind, submitted_amount, submitted_currency, exchange_rate, lark_approval_status)",
        "shipment_number",
      ),
      fetchAll(
        supabase,
        "shipment_shipping_invoices",
        "id, shipment_id, po_id, invoice_number, amount, currency, exchange_rate",
        "invoice_date",
      ),
      fetchAll(
        supabase,
        "delivery_notes",
        "po_id, dn_number, delivery_date, delivery_note_lines(product_name, total_pcs)",
        "delivery_date",
      ),
      fetchAll(
        supabase,
        "primary_packaging_delivery_notes",
        "po_id, dn_number, delivery_date, primary_packaging_delivery_note_lines(product_name, total_pcs)",
        "delivery_date",
      ),
      fetchAll(
        supabase,
        "packaging_batch_allocations",
        "id, shipment_item_id, packaging_po_line_id, fg_po_line_id, qty",
        "created_at",
      ),
    ]);
  const [codeRows, nameRows, sourcingRows, extractAllocationRows, extractNoteRows, historicalExtractRows] =
    await Promise.all([
      fetchOptional(supabase, "extract_codes", "extract_id, item_code, extract_name", "item_code"),
      fetchOptional(
        supabase,
        "extract_item_name_mappings",
        "extract_id, manufacturer_name",
        "manufacturer_name",
      ),
      fetchOptional(
        supabase,
        "fg_extract_sourcing",
        "fg_po_line_id, extract_id, source",
        "created_at",
      ),
      fetchExtractAllocations(supabase),
      fetchOptional(
        supabase,
        "extract_inbound_delivery_notes",
        "po_id, extract_inbound_delivery_note_lines(item_code, extract_name)",
        "delivery_date",
      ),
      fetchOptional(
        supabase,
        "historical_extract_purchases",
        "id, extract_id, supplier_name, purchased_on, kg, amount, currency, exchange_rate",
        "purchased_on",
      ),
    ]);

  const skus = skuRows.map((row) => ({
    id: String(row.id),
    code: String(row.sku_code ?? ""),
    name: String(row.name ?? ""),
    isPackaging: Boolean(row.is_packaging),
    isExtract: Boolean(row.is_extract),
  }));
  const tokensByExtract = new Map<string, string[]>();
  function addExtractToken(extractId: string, value: unknown) {
    const text = String(value ?? "").trim();
    if (!extractId || !text) return;
    const list = tokensByExtract.get(extractId) ?? [];
    list.push(text);
    tokensByExtract.set(extractId, list);
  }
  for (const row of codeRows) {
    addExtractToken(String(row.extract_id ?? ""), row.item_code);
    addExtractToken(String(row.extract_id ?? ""), row.extract_name);
  }
  for (const row of nameRows) {
    addExtractToken(String(row.extract_id ?? ""), row.manufacturer_name);
  }
  const skuTokens = skus.map((sku) => ({ id: sku.id, code: sku.code, name: sku.name }));

  const world: LandedWorld = {
    skus,
    bom: bomRows.map((row) => ({
      productSkuId: String(row.product_sku_id),
      packagingSkuId: String(row.packaging_sku_id),
      qtyPerUnit: num(row.qty_per_unit) || 1,
    })),
    formulas: formulaRows.flatMap((row) => {
      const extract = embedded(
        row.extracts as { item_no: string; description: string | null } | { item_no: string; description: string | null }[] | null,
      );
      const extractId = String(row.extract_id ?? "");
      const kgPerUnit = num(row.extract_kg_per_unit);
      if (!extractId || !(kgPerUnit > 0)) return [];
      const matchTokens = [
        extract?.item_no ?? "",
        extract?.description ?? "",
        ...(tokensByExtract.get(extractId) ?? []),
      ];
      const purchaseSkuIds = matchExtractSkuIds(matchTokens, skuTokens);
      return [
        {
          productSkuId: String(row.product_sku_id),
          extractId,
          extractSkuId: purchaseSkuIds[0] ?? extractId,
          purchaseSkuIds,
          matchTokens,
          extractName: extract?.description || extract?.item_no || "Extract",
          kgPerUnit,
          effectiveFrom: String(row.effective_from ?? "2000-01-01").slice(0, 10),
        },
      ];
    }),
    pos: poRows.map((row) => {
      const supplier = embedded(row.suppliers as { name: string } | { name: string }[] | null);
      const status = String(row.status ?? "");
      const shapedLines = ((row.purchase_order_lines as Record<string, unknown>[] | null) ?? []).map(
        (line) => {
          const shaped = {
            id: String(line.id),
            qty_ordered: num(line.qty_ordered),
            qty_received: num(line.qty_received),
            unit_cost: numOrNull(line.unit_cost),
            is_closed: Boolean(line.is_closed),
          } as PurchaseOrderLine;
          return { raw: line, shaped };
        },
      );
      const totals = computePoInvoiceTotals({
        status: status as "received",
        discount_amount: num(row.discount_amount),
        tax_pct: num(row.tax_pct),
        pph_pct: num(row.pph_pct),
        other_charges: num(row.other_charges),
        lines: shapedLines.map((line) => line.shaped),
      });
      return {
        id: String(row.id),
        number: String(row.po_number ?? ""),
        orderDate: row.order_date ? String(row.order_date).slice(0, 10) : null,
        supplierName: supplier?.name ?? "",
        currency: String(row.currency ?? "IDR"),
        invoiceTotal: totals.invoiceTotal,
        pphAmount: totals.pph,
        surveyorAmount: numOrNull(row.surveyor_amount),
        surveyorCurrency: (row.surveyor_currency as string | null) ?? null,
        surveyorExchangeRate: numOrNull(row.surveyor_exchange_rate),
        payments: ((row.po_payments as Record<string, unknown>[] | null) ?? []).map((payment) => ({
          amount: num(payment.amount),
          currency: String(payment.currency ?? row.currency ?? "IDR"),
          exchangeRate: numOrNull(payment.exchange_rate),
          taxWithholding: num(payment.tax_withholding),
        })),
        lines: shapedLines.map(({ raw, shaped }) => ({
          id: shaped.id,
          skuId: String(raw.sku_id),
          costQty: billableLineQty(shaped, { status: status as "received" }),
          qtyOrdered: shaped.qty_ordered,
          unitCost: shaped.unit_cost ?? 0,
          receipts: ((raw.po_receipts as Record<string, unknown>[] | null) ?? []).map(
            (receipt) => ({
              date: String(receipt.received_date),
              qty: num(receipt.qty_received),
            }),
          ),
        })),
      };
    }),
    shipments: shipmentRows.map((row) => ({
      id: String(row.id),
      number: String(row.shipment_number ?? ""),
      shipmentType:
        row.shipment_type === "local" || row.shipment_type === "air" || row.shipment_type === "sea"
          ? row.shipment_type
          : "sea",
      deliveryDate: String(row.expected_delivery_date ?? ""),
      paymentRequests: ((row.shipment_lark_submissions as Record<string, unknown>[] | null) ?? [])
        .filter((submission) => {
          if (submission.invoice_kind !== "shipping") return false;
          const status = String(submission.lark_approval_status ?? "");
          return !IGNORED_SHIPPING_STATUS.has(status);
        })
        .map((submission) => ({
          amount: num(submission.submitted_amount),
          currency: String(submission.submitted_currency ?? "IDR"),
          exchangeRate: numOrNull(submission.exchange_rate),
        })),
      lines: ((row.shipment_items as Record<string, unknown>[] | null) ?? []).map((item) => ({
        id: String(item.id),
        poLineId: String(item.po_line_id),
        quantity: num(item.quantity),
        grossWeightKg: numOrNull(item.gross_weight_kg),
      })),
    })),
    historicalInvoices: invoiceRows.map((row) => ({
      id: String(row.id),
      shipmentId: (row.shipment_id as string | null) ?? null,
      poId: (row.po_id as string | null) ?? null,
      invoiceNumber: String(row.invoice_number ?? ""),
      amount: num(row.amount),
      currency: String(row.currency ?? "IDR"),
      exchangeRate: numOrNull(row.exchange_rate),
    })),
    allocations: allocationRows.map((row) => ({
      id: String(row.id),
      shipmentItemId: (row.shipment_item_id as string | null) ?? null,
      packagingPoLineId: String(row.packaging_po_line_id),
      fgPoLineId: String(row.fg_po_line_id),
      qty: num(row.qty),
    })),
    extractSourcing: sourcingRows.flatMap((row) => {
      const source = String(row.source ?? "");
      if (source !== "fti" && source !== "manufacturer") return [];
      return [
        {
          fgPoLineId: String(row.fg_po_line_id),
          extractKey: String(row.extract_id),
          source,
        },
      ];
    }),
    extractAllocations: extractAllocationRows.map((row) => ({
      fgPoLineId: String(row.fg_po_line_id),
      extractPoLineId: row.extract_po_line_id ? String(row.extract_po_line_id) : null,
      historicalPurchaseId: row.historical_extract_purchase_id
        ? String(row.historical_extract_purchase_id)
        : null,
      kg: num(row.kg),
    })),
    historicalExtractPurchases: historicalExtractRows.map((row) => ({
      id: String(row.id),
      extractId: String(row.extract_id),
      supplierName: String(row.supplier_name ?? ""),
      purchasedOn: String(row.purchased_on ?? "").slice(0, 10),
      kg: num(row.kg),
      amount: num(row.amount),
      currency: String(row.currency ?? "IDR"),
      exchangeRate: numOrNull(row.exchange_rate),
    })),
    extractDeliveries: extractNoteRows.flatMap((row) => {
      const poId = row.po_id as string | null;
      if (!poId) return [];
      const lines =
        (row.extract_inbound_delivery_note_lines as
          | { item_code?: string; extract_name?: string }[]
          | null) ?? [];
      const tokens = lines.flatMap((line) => [line.item_code ?? "", line.extract_name ?? ""]);
      if (tokens.every((token) => !token.trim())) return [];
      return [{ poId: String(poId), tokens }];
    }),
    deliveryNotes: [...secondaryNotes, ...primaryNotes].flatMap((row) => {
      const poId = row.po_id as string | null;
      if (!poId) return [];
      const lines =
        (row.delivery_note_lines as { product_name: string; total_pcs?: unknown }[] | null) ??
        (row.primary_packaging_delivery_note_lines as { product_name: string; total_pcs?: unknown }[] | null) ??
        [];
      return [
        {
          poId,
          dnNumber: String(row.dn_number ?? ""),
          deliveryDate: String(row.delivery_date ?? ""),
          lines: lines.map((line) => ({
            productName: String(line.product_name ?? ""),
            pcs: num(line.total_pcs),
          })),
        },
      ];
    }),
  };

  return buildLandedCosts(world);
}
