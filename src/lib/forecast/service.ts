import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildRestockPlanFromSeries,
  DAYS_PER_MONTH,
  DEFAULT_LEAD_TIME_MONTHS,
  DEFAULT_SAFETY_STOCK_MONTHS,
  DEFAULT_TARGET_STOCK_MONTHS,
  getCompletedMonthBounds,
  type SkuForecastInput,
} from "@/lib/forecast/demand";
import { enrichWithIncomingBatchStockout } from "@/lib/forecast/pipeline-stockout";
import { applyClearanceToRecommendations } from "@/lib/forecast/stock-status";
import { fetchAllRpc, fetchAllRows } from "@/lib/supabase/fetch-all";
import type { RestockRecommendation } from "@/types/database";

export interface ForecastParams {
  leadTimeDays?: number;
  safetyStockMonths?: number;
  targetStockMonths?: number;
  historyDays?: number;
  ewmaDays?: number;
}

/**
 * Shared forecast loader used by the inventory API and the dashboard overview.
 * Pulls per-SKU demand series + stock from Postgres, nets in open-PO quantity,
 * and returns the ranked restock plan. Packaging and extract SKUs are
 * supplementary and excluded even if they were inbounded via procurement.
 */
export async function loadRestockRecommendationsUncached(
  supabase: SupabaseClient,
  params: ForecastParams = {},
): Promise<{ recommendations: RestockRecommendation[]; skuCount: number }> {
  const leadTimeDays =
    params.leadTimeDays ?? DEFAULT_LEAD_TIME_MONTHS * DAYS_PER_MONTH;
  const safetyStockMonths =
    params.safetyStockMonths ?? DEFAULT_SAFETY_STOCK_MONTHS;
  const targetStockMonths =
    params.targetStockMonths ?? DEFAULT_TARGET_STOCK_MONTHS;
  const historyDays = params.historyDays ?? 90;
  const ewmaDays = params.ewmaDays ?? 30;
  const { l6mStart, l6mEnd } = getCompletedMonthBounds();

  const [data, onOrderRows, skuFlags, minOnHandBySku] = await Promise.all([
    fetchAllRpc<Record<string, unknown>>(supabase, "get_sku_forecast_base", {
      p_history_days: historyDays,
      p_ewma_days: ewmaDays,
    }),
    fetchAllRpc<{ sku_code: string; on_order_qty: number }>(
      supabase,
      "get_on_order_qty_by_sku",
      {},
    ),
    fetchAllRows<{
      sku_code: string;
      is_clearance: boolean;
      is_packaging: boolean;
      is_extract: boolean;
    }>(() =>
      supabase
        .from("skus")
        .select("sku_code, is_clearance, is_packaging, is_extract")
        .or("is_clearance.eq.true,is_packaging.eq.true,is_extract.eq.true"),
    ),
    loadMinOnHandBySku(supabase, l6mStart, l6mEnd),
  ]);
  const supplementaryCodes = new Set<string>();
  const clearanceCodes: string[] = [];
  for (const row of skuFlags) {
    if (row.is_packaging || row.is_extract) {
      supplementaryCodes.add(row.sku_code);
    }
    if (row.is_clearance) clearanceCodes.push(row.sku_code);
  }

  const inputs: SkuForecastInput[] = data
    .map((row: Record<string, unknown>) => ({
      sku_code: String(row.sku_code),
      franchise_name: row.franchise_name ? String(row.franchise_name) : null,
      qty_on_hand: Number(row.qty_on_hand),
      stock_as_of: row.stock_as_of ? String(row.stock_as_of) : null,
      history_days: Number(row.history_days ?? 0),
      demand_start_date: row.demand_start_date
        ? String(row.demand_start_date)
        : null,
      first_sale_date: row.first_sale_date
        ? String(row.first_sale_date)
        : null,
      demand_qtys: (row.demand_qtys as number[] | null)?.map(Number) ?? [],
      min_on_hand_by_month: Object.fromEntries(
        minOnHandBySku.get(String(row.sku_code)) ?? [],
      ),
    }))
    .filter((row: SkuForecastInput) => !supplementaryCodes.has(row.sku_code));

  const onOrderBySku = new Map<string, number>();
  for (const row of onOrderRows) {
    onOrderBySku.set(String(row.sku_code), Number(row.on_order_qty));
  }

  const plan = buildRestockPlanFromSeries(
    inputs,
    { leadTimeDays, safetyStockMonths, targetStockMonths },
    onOrderBySku,
  );

  const withBatches = await enrichWithIncomingBatchStockout(supabase, plan);
  const recommendations = applyClearanceToRecommendations(
    withBatches,
    clearanceCodes,
  );

  return { recommendations, skuCount: inputs.length };
}

/**
 * Parse `get_forecast_min_on_hand`: `{ sku_code: { "YYYY-MM": minQty } }`.
 * Months with no warehouse snapshot are absent, matching the previous
 * in-memory reduction.
 */
export function minOnHandByMonthFromJson(
  payload: unknown,
): Map<string, Map<string, number>> {
  let value = payload;
  if (typeof value === "string") {
    value = value ? (JSON.parse(value) as unknown) : {};
  }
  const mins = new Map<string, Map<string, number>>();
  if (!value || typeof value !== "object" || Array.isArray(value)) return mins;

  for (const [skuCode, byMonth] of Object.entries(value)) {
    if (!byMonth || typeof byMonth !== "object" || Array.isArray(byMonth)) {
      continue;
    }
    const months = new Map<string, number>();
    for (const [month, qty] of Object.entries(
      byMonth as Record<string, unknown>,
    )) {
      months.set(month, Number(qty));
    }
    mins.set(skuCode, months);
  }
  return mins;
}

/**
 * Lowest combined on-hand in the forecast warehouses for each completed month
 * that has a stock upload. Months with no snapshot are omitted.
 *
 * The database sums alias-resolved quantities across forecast locations for
 * each day, then keeps the lowest day in the month. On-hand quantities are
 * whole units, so that sum matches the previous JavaScript total.
 */
async function loadMinOnHandBySku(
  supabase: SupabaseClient,
  rangeStart: string,
  rangeEnd: string,
): Promise<Map<string, Map<string, number>>> {
  const { data, error } = await supabase.rpc("get_forecast_min_on_hand", {
    p_start: rangeStart,
    p_end: rangeEnd,
  });
  if (error) throw error;
  return minOnHandByMonthFromJson(data);
}

export async function loadRestockRecommendations(
  _supabase: SupabaseClient,
  params: ForecastParams = {},
): Promise<{ recommendations: RestockRecommendation[]; skuCount: number }> {
  const { getCachedRestockRecommendations } = await import(
    "@/lib/forecast/cache"
  );
  return getCachedRestockRecommendations(params)();
}
