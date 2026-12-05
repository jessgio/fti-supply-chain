import { preserveFractionalMoney } from "@/lib/procurement/currencies";
import { poCurrencyTolerance } from "@/lib/procurement/po-payment-status";

/**
 * Landed cost per manufacturing batch.
 *
 * Supplier withholding is stored beside the payment: `amount` is the cash
 * the supplier receives, and `taxWithholding` is paid to the government.
 * Cost uses `amount` only, so withholding never increases the cost.
 */

export type CostBasis =
  | "paid"
  | "not_fully_paid"
  | "not_paid"
  | "missing_fx"
  | "none"
  | "gap"
  | "pending";

export interface CostCell {
  idrPerPiece: number | null;
  basis: CostBasis;
  label: string;
  /** Soft reminder. It is not a confirmed zero and does not block the total. */
  note?: string;
}

export interface GoodsPayment {
  amount: number;
  currency: string;
  exchangeRate: number | null;
  /** Withheld tax. Stored separately from amount and excluded from cost. */
  taxWithholding?: number;
}

export interface PoLineCostInput {
  id: string;
  /** Quantity the invoice cost covers (ordered, or received when the order is short-closed). */
  costQty: number;
  unitCost: number;
}

export interface PoGoodsCost {
  totalIdr: number | null;
  basis: CostBasis;
  lineIdr: Record<string, number | null>;
  perPiece: Record<string, number | null>;
}

export interface ShippingLineInput {
  id: string;
  quantity: number;
  grossWeightKg: number | null;
}

export interface ShippingAllocation {
  source: "payment_request" | "historical_invoice" | "pending" | "none";
  duplicate: boolean;
  /** Null when the bill cannot be split. */
  lineIdr: Record<string, number | null>;
  gap: string | null;
}

export interface PartLink {
  packagingSkuId: string;
  fgSkuId: string;
  dnNumber: string;
  deliveryDate: string;
  /** Pieces of this part named on the delivery note. */
  pcs: number;
}

const NAME_STOP = new Set([
  "FROM",
  "THIS",
  "ISLAND",
  "FTI",
  "WITH",
  "AND",
  "THE",
  "FOR",
  "ML",
  "PCS",
]);

function roundMoney(value: number): number {
  return preserveFractionalMoney(value);
}

function paymentIdr(payment: GoodsPayment): number | null {
  if (!(payment.amount > 0)) return 0;
  if (payment.currency === "IDR") return roundMoney(payment.amount);
  if (payment.exchangeRate != null && payment.exchangeRate > 0) {
    return Math.round(payment.amount * payment.exchangeRate);
  }
  return null;
}

function allocateByWeight(
  total: number,
  weights: Record<string, number>,
): Record<string, number> {
  const ids = Object.keys(weights);
  const positive = ids.filter((id) => weights[id]! > 0);
  const sum = positive.reduce((acc, id) => acc + weights[id]!, 0);
  const out: Record<string, number> = {};
  for (const id of ids) out[id] = 0;
  if (!(sum > 0) || !(total > 0)) return out;
  let assigned = 0;
  positive.forEach((id, index) => {
    if (index === positive.length - 1) {
      out[id] = roundMoney(total - assigned);
      return;
    }
    const share = roundMoney((total * weights[id]!) / sum);
    out[id] = share;
    assigned += share;
  });
  return out;
}

/**
 * Goods cost of one purchase order in rupiah, excluding withholding.
 * A deposit is scaled up to the full order value and labeled not fully paid.
 * An order with no payment uses the order price in rupiah, or is blocked when
 * the currency has no logged rate.
 */
export function poGoodsCost(input: {
  currency: string;
  /** Invoice payable to the supplier. Already net of the order's PPh percent. */
  invoiceTotal: number;
  /** PPh already subtracted inside invoiceTotal. */
  pphAmount: number;
  lines: PoLineCostInput[];
  payments: GoodsPayment[];
}): PoGoodsCost {
  const currency = input.currency || "IDR";
  const withholding = input.payments.reduce((sum, payment) => {
    if ((payment.currency || currency) !== currency) return sum;
    const tax = Number(payment.taxWithholding ?? 0);
    return sum + (Number.isFinite(tax) && tax > 0 ? tax : 0);
  }, 0);
  const extraWithholding = Math.max(0, withholding - Math.max(0, input.pphAmount));
  const target = Math.max(0, input.invoiceTotal - extraWithholding);
  const weights: Record<string, number> = {};
  const valueWeights: Record<string, number> = {};
  let anyValue = false;
  for (const line of input.lines) {
    const qty = line.costQty > 0 ? line.costQty : 0;
    const value = qty * Math.max(0, line.unitCost);
    valueWeights[line.id] = value;
    if (value > 0) anyValue = true;
  }
  for (const line of input.lines) {
    const qty = line.costQty > 0 ? line.costQty : 0;
    // A real zero price stays zero. Quantity is only a fallback when no line has a price.
    weights[line.id] = anyValue ? valueWeights[line.id]! : qty;
  }

  const empty = (basis: CostBasis, total: number | null): PoGoodsCost => {
    const lineIdr: Record<string, number | null> = {};
    const perPiece: Record<string, number | null> = {};
    if (total == null) {
      for (const line of input.lines) {
        lineIdr[line.id] = null;
        perPiece[line.id] = null;
      }
      return { totalIdr: null, basis, lineIdr, perPiece };
    }
    const shares = allocateByWeight(total, weights);
    for (const line of input.lines) {
      const idr = shares[line.id] ?? 0;
      lineIdr[line.id] = idr;
      perPiece[line.id] = line.costQty > 0 ? roundMoney(idr / line.costQty) : null;
    }
    return { totalIdr: total, basis, lineIdr, perPiece };
  };

  const paidCurrency = input.payments.reduce((sum, payment) => {
    if ((payment.currency || currency) !== currency) return sum;
    return sum + (payment.amount > 0 ? payment.amount : 0);
  }, 0);

  if (!(paidCurrency > 0)) {
    if (currency !== "IDR") return empty("missing_fx", null);
    const orderPrice = input.lines.reduce(
      (sum, line) => sum + Math.max(0, line.costQty) * Math.max(0, line.unitCost),
      0,
    );
    return empty("not_paid", roundMoney(orderPrice));
  }

  let paidIdr = 0;
  for (const payment of input.payments) {
    if ((payment.currency || currency) !== currency) continue;
    const idr = paymentIdr(payment);
    if (idr == null) return empty("missing_fx", null);
    paidIdr += idr;
  }
  paidIdr = roundMoney(paidIdr);

  const tolerance = poCurrencyTolerance(currency);
  if (paidCurrency + tolerance >= target) {
    return empty("paid", paidIdr);
  }
  if (!(target > 0)) return empty("paid", paidIdr);
  return empty("not_fully_paid", roundMoney(paidIdr * (target / paidCurrency)));
}

export function amountToIdr(
  amount: number,
  currency: string,
  exchangeRate: number | null,
): number | null {
  return paymentIdr({ amount, currency, exchangeRate });
}

/** Surveyor fee per packaging piece. Null surveyor amount is a real zero. */
export function surveyorPerPiece(input: {
  amount: number | null;
  currency: string | null;
  exchangeRate: number | null;
  packagingQty: number;
  /** Used when the order has no packaging lines. */
  fallbackQty: number;
}): CostCell {
  if (input.amount == null || !(input.amount > 0)) {
    return {
      idrPerPiece: 0,
      basis: "none",
      label: "No surveyor fee on this order.",
    };
  }
  const currency = input.currency || "IDR";
  const idr = amountToIdr(input.amount, currency, input.exchangeRate);
  if (idr == null) {
    return {
      idrPerPiece: null,
      basis: "missing_fx",
      label: "Surveyor fee has no exchange rate.",
    };
  }
  const qty = input.packagingQty > 0 ? input.packagingQty : input.fallbackQty;
  if (!(qty > 0)) {
    return {
      idrPerPiece: null,
      basis: "gap",
      label: "Surveyor fee has no pieces to divide by.",
    };
  }
  const perPiece = roundMoney(idr / qty);
  const split = input.packagingQty > 0
    ? "Divided by every packaging piece on the order."
    : "This order has no packaging, so the fee is divided by the pieces ordered.";
  return { idrPerPiece: perPiece, basis: "paid", label: split };
}

/**
 * Split one shipping bill by gross weight.
 * A missing weight blocks the split instead of guessing from quantity.
 */
export function allocateShipmentShipping(input: {
  paymentRequestIdr: number | null;
  historicalIdr: number | null;
  lines: ShippingLineInput[];
}): ShippingAllocation {
  const hasPayment = input.paymentRequestIdr != null && input.paymentRequestIdr > 0;
  const hasHistorical = input.historicalIdr != null && input.historicalIdr > 0;
  const duplicate = hasPayment && hasHistorical;
  const source: ShippingAllocation["source"] = hasPayment
    ? "payment_request"
    : hasHistorical
      ? "historical_invoice"
      : "none";
  const amount = hasPayment
    ? input.paymentRequestIdr
    : hasHistorical
      ? input.historicalIdr
      : null;

  const lineIdr: Record<string, number | null> = {};
  for (const line of input.lines) lineIdr[line.id] = null;

  if (amount == null) {
    return {
      source,
      duplicate,
      lineIdr,
      gap: "Shipping invoice not logged.",
    };
  }

  const active = input.lines.filter((line) => line.quantity > 0);
  if (active.length === 0) {
    return { source, duplicate, lineIdr, gap: "Shipment has no pieces." };
  }
  if (active.some((line) => line.grossWeightKg == null || !(line.grossWeightKg > 0))) {
    return {
      source,
      duplicate,
      lineIdr,
      gap: "Gross weight is missing, so shipping was not split.",
    };
  }

  const weights: Record<string, number> = {};
  for (const line of active) weights[line.id] = line.grossWeightKg!;
  const shares = allocateByWeight(amount, weights);
  for (const line of active) lineIdr[line.id] = shares[line.id] ?? 0;
  return { source, duplicate, lineIdr, gap: null };
}

export function dnComponent(productName: string): string | null {
  const hash = productName.includes("#")
    ? productName.slice(productName.lastIndexOf("#") + 1)
    : productName;
  const text = ` ${hash.toUpperCase().replace(/[^A-Z0-9]+/g, " ").replace(/\s+/g, " ").trim()} `;
  if (text.includes(" UNIT BOX ") || text.includes(" UNITBOX ")) return "UNIT BOX";
  if (text.includes(" EFLUTE ") || text.includes(" SLEEVE ")) return "EFLUTE";
  if (text.includes(" TUBE ")) return "TUBE";
  if (text.includes(" DROPPER ")) return "DROPPER";
  if (text.includes(" BOTTLE ")) return "BOTTLE";
  if (text.includes(" PUMP ")) return "PUMP";
  if (text.includes(" NOZZLE ")) return "NOZZLE";
  if (text.includes(" PLUG ")) return "PLUG";
  if (text.includes(" LID ")) return "LID";
  if (text.includes(" JAR ")) return "JAR";
  if (text.includes(" CAP ")) return "CAP";
  return null;
}

export function partMatchesComponent(
  skuName: string,
  skuCode: string,
  component: string,
): boolean {
  const hay = ` ${`${skuName} ${skuCode}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
  if (component === "UNIT BOX") {
    return hay.includes(" UNIT BOX ") || hay.includes(" UNITBOX ") || hay.includes(" UB ");
  }
  if (component === "TUBE") {
    return hay.includes(" TUBE ") || hay.includes(" CAPTUBE ");
  }
  if (component === "CAP") {
    return hay.includes(" CAP ") && !hay.includes(" CAPTUBE ");
  }
  return hay.includes(` ${component} `);
}

function nameTokens(value: string): Set<string> {
  const beforeHash = value.includes("#") ? value.slice(0, value.lastIndexOf("#")) : value;
  return new Set(
    beforeHash
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .split(" ")
      .map((token) => token.trim())
      .filter((token) => token.length >= 4 && !NAME_STOP.has(token)),
  );
}

function tokenScore(left: string, right: string): number {
  const a = nameTokens(left);
  const b = nameTokens(right);
  let score = 0;
  for (const token of a) {
    if (b.has(token)) score += 1;
  }
  return score;
}

export interface DeliveryNoteInput {
  poId: string;
  dnNumber: string;
  deliveryDate: string;
  lines: Array<{ productName: string; pcs?: number }>;
}

export interface BomLink {
  productSkuId: string;
  packagingSkuId: string;
  qtyPerUnit: number;
}

export interface SkuRef {
  id: string;
  code: string;
  name: string;
}

/**
 * Match delivery-note lines to recipe parts for a manufacturing order.
 * Notes whose order is not a finished-good run are ignored.
 */
export function matchDeliveryNotes(input: {
  notes: DeliveryNoteInput[];
  fgLinesByPo: Record<string, SkuRef[]>;
  bom: BomLink[];
  parts: Record<string, SkuRef>;
}): PartLink[] {
  const links: PartLink[] = [];
  const seen = new Set<string>();

  for (const note of input.notes) {
    const fgLines = input.fgLinesByPo[note.poId] ?? [];
    if (fgLines.length === 0) continue;

    for (const line of note.lines) {
      const component = dnComponent(line.productName);
      if (!component) continue;

      let fg: SkuRef | null = null;
      if (fgLines.length === 1) {
        fg = fgLines[0]!;
      } else {
        let best: SkuRef | null = null;
        let bestScore = 0;
        let tied = false;
        for (const candidate of fgLines) {
          const score = tokenScore(line.productName, `${candidate.name} ${candidate.code}`);
          if (score > bestScore) {
            best = candidate;
            bestScore = score;
            tied = false;
          } else if (score === bestScore && score > 0) {
            tied = true;
          }
        }
        if (best && bestScore > 0 && !tied) fg = best;
      }
      if (!fg) continue;

      const recipe = input.bom.filter((row) => row.productSkuId === fg!.id);
      const matches = recipe.filter((row) => {
        const part = input.parts[row.packagingSkuId];
        if (!part) return false;
        return partMatchesComponent(part.name, part.code, component);
      });
      if (matches.length !== 1) continue;
      const packagingSkuId = matches[0]!.packagingSkuId;
      const pcs = line.pcs != null && line.pcs > 0 ? line.pcs : 0;
      const key = `${note.poId}:${fg.id}:${packagingSkuId}:${note.dnNumber}`;
      if (seen.has(key)) {
        const existing = links.find(
          (link) =>
            link.fgSkuId === fg!.id &&
            link.packagingSkuId === packagingSkuId &&
            link.dnNumber === note.dnNumber,
        );
        if (existing) existing.pcs += pcs;
        continue;
      }
      seen.add(key);
      links.push({
        packagingSkuId,
        fgSkuId: fg.id,
        dnNumber: note.dnNumber,
        deliveryDate: note.deliveryDate,
        pcs,
      });
    }
  }

  return links;
}

export interface ReceiptInput {
  date: string;
  qty: number;
}

export interface LandedPoLine {
  id: string;
  skuId: string;
  costQty: number;
  qtyOrdered: number;
  unitCost: number;
  receipts: ReceiptInput[];
}

export interface LandedPo {
  id: string;
  number: string;
  /** Order date. A purchase ordered after the batch is not a cost of that batch. */
  orderDate?: string | null;
  supplierName: string;
  currency: string;
  invoiceTotal: number;
  pphAmount: number;
  surveyorAmount: number | null;
  surveyorCurrency: string | null;
  surveyorExchangeRate: number | null;
  lines: LandedPoLine[];
  payments: GoodsPayment[];
}

export interface LandedShipmentLine {
  /** Shipment line id. Falls back to the purchase-order line when a test omits it. */
  id?: string;
  poLineId: string;
  quantity: number;
  grossWeightKg: number | null;
}

export interface HistoricalShippingInvoice {
  id: string;
  shipmentId: string | null;
  poId: string | null;
  invoiceNumber: string;
  amount: number;
  currency: string;
  exchangeRate: number | null;
}

export interface LandedShipment {
  id: string;
  number: string;
  /** Sea and air carry import freight. Local manufacturer delivery is free unless a bill is logged. */
  shipmentType?: "sea" | "air" | "local";
  deliveryDate: string;
  /** Shipping payment requests. Tax requests are omitted by the caller. */
  paymentRequests: Array<{
    amount: number;
    currency: string;
    exchangeRate: number | null;
  }>;
  lines: LandedShipmentLine[];
}

export interface LandedFormula {
  productSkuId: string;
  /** Ledger extract id. Falls back to extractSkuId in tests. */
  extractId?: string;
  extractSkuId: string;
  /** Every SKU that is this extract, including a purchase code that differs from the formula code. */
  purchaseSkuIds?: string[];
  /** Codes and names used to recognise a delivery note for this extract. */
  matchTokens?: string[];
  extractName: string;
  kgPerUnit: number;
  /** First production date this version applies. Omitted versions apply to every date. */
  effectiveFrom?: string;
}

export interface ExtractSourcingChoice {
  fgPoLineId: string;
  extractKey: string;
  source: "fti" | "manufacturer";
}

export interface ExtractLotAllocation {
  fgPoLineId: string;
  extractPoLineId?: string | null;
  historicalPurchaseId?: string | null;
  kg: number;
}

export interface HistoricalExtractPurchase {
  id: string;
  extractId: string;
  supplierName: string;
  purchasedOn: string;
  kg: number;
  amount: number;
  currency: string;
  exchangeRate: number | null;
}

export interface ExtractDeliveryHint {
  poId: string;
  tokens: string[];
}

export interface PackagingAllocation {
  id: string;
  shipmentItemId: string | null;
  packagingPoLineId: string;
  fgPoLineId: string;
  qty: number;
}

export interface LandedWorld {
  skus: Array<SkuRef & { isPackaging: boolean; isExtract: boolean }>;
  bom: BomLink[];
  formulas: LandedFormula[];
  pos: LandedPo[];
  shipments: LandedShipment[];
  historicalInvoices: HistoricalShippingInvoice[];
  deliveryNotes: DeliveryNoteInput[];
  /** Pieces of a packaging line assigned to a finished-good run. */
  allocations?: PackagingAllocation[];
  /** Explicit FTI or manufacturer supply for one extract on a finished-good line. */
  extractSourcing?: ExtractSourcingChoice[];
  /** Kilograms of a specific extract purchase assigned to a finished-good line. */
  extractAllocations?: ExtractLotAllocation[];
  /** Extract sent to the manufacturer for a finished-good order. */
  extractDeliveries?: ExtractDeliveryHint[];
  /** Opening extract stock bought before purchases were recorded in the dashboard. */
  historicalExtractPurchases?: HistoricalExtractPurchase[];
}

export interface ExtractDrill {
  extractSkuId: string;
  name: string;
  kgPerUnit: number;
  ratePerKg: number | null;
  idrPerPiece: number | null;
  label: string;
}

export interface PartDrill {
  skuId: string;
  skuCode: string;
  skuName: string;
  qtyPerUnit: number;
  purchase: CostCell;
  shipping: CostCell;
  surveyor: CostCell;
  link: "allocation" | "delivery_note" | "average";
  linkDetail: string;
}

export interface BatchCost {
  id: string;
  poId: string;
  poNumber: string;
  supplierName: string;
  kind: "filling_run" | "bought_complete";
  receiptDates: string[];
  asOf: string | null;
  piecesReceived: number;
  purchase: CostCell;
  shipping: CostCell;
  surveyor: CostCell;
  extract: CostCell;
  filling: CostCell;
  landedPerPiece: number | null;
  parts: PartDrill[];
  extracts: ExtractDrill[];
  shippingDuplicate: boolean;
}

export interface ProductLandedCost {
  skuId: string;
  skuCode: string;
  skuName: string;
  batches: BatchCost[];
  weightedAveragePerPiece: number | null;
  weightedPieces: number;
  incompleteBatches: number;
}

function onOrBefore(date: string, asOf: string): boolean {
  return date <= asOf;
}

function cell(
  idrPerPiece: number | null,
  basis: CostBasis,
  label: string,
): CostCell {
  return { idrPerPiece, basis, label };
}

function sumPieceCells(cells: CostCell[], empty: CostCell): CostCell {
  if (cells.length === 0) return empty;
  const blocked = cells.find((item) => item.idrPerPiece == null);
  if (blocked) return blocked;
  const idr = roundMoney(
    cells.reduce((sum, item) => sum + (item.idrPerPiece ?? 0), 0),
  );
  const basis: CostBasis = cells.some((item) => item.basis === "not_fully_paid")
    ? "not_fully_paid"
    : cells.some((item) => item.basis === "not_paid")
      ? "not_paid"
      : cells.some((item) => item.basis === "missing_fx")
        ? "missing_fx"
        : cells.every((item) => item.basis === "none")
          ? "none"
          : "paid";
  return cell(idr, basis, cells.map((item) => item.label).filter(Boolean).join(" "));
}

interface ResolvedShippingLine {
  shipmentId: string;
  shipmentNumber: string;
  shipmentItemId: string;
  poLineId: string;
  skuId: string;
  quantity: number;
  deliveryDate: string;
  shippingIdr: number | null;
  gap: string | null;
  duplicate: boolean;
  source: ShippingAllocation["source"];
}

function invoiceIdr(invoice: HistoricalShippingInvoice): number | null {
  return amountToIdr(invoice.amount, invoice.currency, invoice.exchangeRate);
}

function shipmentLineId(line: LandedShipmentLine): string {
  return line.id ?? line.poLineId;
}

function nameShippingGap(gap: string, shipmentNumber: string): string {
  if (gap.startsWith("Gross weight")) {
    return `Gross weight is missing on ${shipmentNumber}.`;
  }
  if (gap === "Shipping invoice not logged.") {
    return `Shipping invoice not logged for ${shipmentNumber}.`;
  }
  if (gap === "Shipment has no pieces.") {
    return `Shipment ${shipmentNumber} has no pieces to split a shipping bill across.`;
  }
  if (gap.includes("exchange rate") && !gap.includes(shipmentNumber)) {
    return `${gap.replace(/\.$/, "")} on shipment ${shipmentNumber}.`;
  }
  return gap;
}

function resolveShipping(world: LandedWorld, lineSku: Map<string, string>, linePo: Map<string, string>): ResolvedShippingLine[] {
  const resolved: ResolvedShippingLine[] = [];
  const shipmentHasPayment = new Set<string>();
  const shipmentHasManual = new Set<string>();

  for (const shipment of world.shipments) {
    const requests = shipment.paymentRequests.filter((row) => row.amount > 0);
    let paymentIdr: number | null = null;
    let paymentGap: string | null = null;
    if (requests.length > 0) {
      let sum = 0;
      for (const request of requests) {
        const idr = amountToIdr(request.amount, request.currency, request.exchangeRate);
        if (idr == null) {
          paymentGap = "Shipping payment has no exchange rate.";
          break;
        }
        sum += idr;
      }
      if (!paymentGap) paymentIdr = roundMoney(sum);
      shipmentHasPayment.add(shipment.id);
    }

    const manuals = world.historicalInvoices.filter(
      (invoice) => invoice.shipmentId === shipment.id,
    );
    if (manuals.length > 0) shipmentHasManual.add(shipment.id);

    const poIds = new Set(
      shipment.lines.map((line) => linePo.get(line.poLineId)).filter((id): id is string => !!id),
    );
    const poOnly = world.historicalInvoices.filter(
      (invoice) => invoice.shipmentId == null && invoice.poId != null && poIds.has(invoice.poId),
    );
    const duplicate =
      paymentIdr != null && (manuals.length > 0 || poOnly.length > 0);

    if (paymentGap || paymentIdr != null) {
      const allocation = paymentGap
        ? {
            source: "payment_request" as const,
            duplicate,
            lineIdr: Object.fromEntries(shipment.lines.map((line) => [line.poLineId, null])),
            gap: paymentGap,
          }
        : allocateShipmentShipping({
            paymentRequestIdr: paymentIdr,
            historicalIdr: manuals.length + poOnly.length > 0 ? 1 : null,
            lines: shipment.lines.map((line) => ({
              id: shipmentLineId(line),
              quantity: line.quantity,
              grossWeightKg: line.grossWeightKg,
            })),
          });
      for (const line of shipment.lines) {
        const itemId = shipmentLineId(line);
        resolved.push({
          shipmentId: shipment.id,
          shipmentNumber: shipment.number,
          shipmentItemId: itemId,
          poLineId: line.poLineId,
          skuId: lineSku.get(line.poLineId) ?? "",
          quantity: line.quantity,
          deliveryDate: shipment.deliveryDate,
          shippingIdr: allocation.lineIdr[itemId] ?? null,
          gap: allocation.gap,
          duplicate: allocation.duplicate || duplicate,
          source: "payment_request",
        });
      }
      continue;
    }

    let manualGap: string | null = null;
    let manualTotal = 0;
    for (const invoice of manuals) {
      const idr = invoiceIdr(invoice);
      if (idr == null) {
        manualGap = `Historical invoice ${invoice.invoiceNumber} has no exchange rate.`;
        break;
      }
      manualTotal += idr;
    }

    if (manuals.length > 0) {
      const explicitZero = manualGap == null && manualTotal === 0;
      const allocation = manualGap || explicitZero
        ? null
        : allocateShipmentShipping({
            paymentRequestIdr: null,
            historicalIdr: manualTotal,
            lines: shipment.lines.map((line) => ({
              id: shipmentLineId(line),
              quantity: line.quantity,
              grossWeightKg: line.grossWeightKg,
            })),
          });
      for (const line of shipment.lines) {
        const itemId = shipmentLineId(line);
        resolved.push({
          shipmentId: shipment.id,
          shipmentNumber: shipment.number,
          shipmentItemId: itemId,
          poLineId: line.poLineId,
          skuId: lineSku.get(line.poLineId) ?? "",
          quantity: line.quantity,
          deliveryDate: shipment.deliveryDate,
          shippingIdr: manualGap ? null : explicitZero ? 0 : (allocation?.lineIdr[itemId] ?? null),
          gap: explicitZero ? null : (manualGap ?? allocation?.gap ?? null),
          duplicate: false,
          source: "historical_invoice",
        });
      }
      continue;
    }

    for (const line of shipment.lines) {
      const skuId = lineSku.get(line.poLineId) ?? "";
      const sku = world.skus.find((row) => row.id === skuId);
      const localFinishedGood =
        shipment.shipmentType === "local" &&
        !!sku &&
        !sku.isPackaging &&
        !sku.isExtract;
      resolved.push({
        shipmentId: shipment.id,
        shipmentNumber: shipment.number,
        shipmentItemId: shipmentLineId(line),
        poLineId: line.poLineId,
        skuId,
        quantity: line.quantity,
        deliveryDate: shipment.deliveryDate,
        shippingIdr: null,
        gap: null,
        duplicate: false,
        source: localFinishedGood ? "pending" : "none",
      });
    }
  }

  const poOnly = world.historicalInvoices.filter(
    (invoice) => invoice.shipmentId == null && invoice.poId != null,
  );
  for (const invoice of poOnly) {
    const poId = invoice.poId!;
    const candidateLines = resolved.filter((line) => {
      if (linePo.get(line.poLineId) !== poId) return false;
      if (shipmentHasPayment.has(line.shipmentId)) return false;
      if (shipmentHasManual.has(line.shipmentId)) return false;
      return line.source === "none" || line.source === "pending";
    });
    const blocked = resolved.some(
      (line) =>
        linePo.get(line.poLineId) === poId &&
        (shipmentHasPayment.has(line.shipmentId) || shipmentHasManual.has(line.shipmentId)),
    );
    if (candidateLines.length === 0) {
      if (blocked) {
        for (const line of resolved) {
          if (linePo.get(line.poLineId) !== poId) continue;
          if (shipmentHasPayment.has(line.shipmentId) || shipmentHasManual.has(line.shipmentId)) {
            line.duplicate = true;
          }
        }
      }
      continue;
    }

    const idr = invoiceIdr(invoice);
    const allocation = idr == null
      ? null
      : allocateShipmentShipping({
          paymentRequestIdr: null,
          historicalIdr: idr,
          lines: candidateLines.map((line) => {
            const shipment = world.shipments.find((row) => row.id === line.shipmentId);
            const source = shipment?.lines.find((row) => row.poLineId === line.poLineId);
            return {
              id: `${line.shipmentId}:${line.poLineId}`,
              quantity: line.quantity,
              grossWeightKg: source?.grossWeightKg ?? null,
            };
          }),
        });

    for (const line of candidateLines) {
      if (idr == null) {
        line.gap = `Historical invoice ${invoice.invoiceNumber} has no exchange rate.`;
        line.source = "historical_invoice";
        line.shippingIdr = null;
        continue;
      }
      if (!(idr > 0)) {
        line.source = "historical_invoice";
        line.gap = null;
        line.shippingIdr = 0;
        continue;
      }
      const key = `${line.shipmentId}:${line.poLineId}`;
      line.source = "historical_invoice";
      line.gap = allocation?.gap ?? null;
      line.shippingIdr = allocation?.gap ? null : (allocation?.lineIdr[key] ?? null);
    }
    if (blocked) {
      for (const line of resolved) {
        if (linePo.get(line.poLineId) !== poId) continue;
        if (shipmentHasPayment.has(line.shipmentId) || shipmentHasManual.has(line.shipmentId)) {
          line.duplicate = true;
        }
      }
    }
  }

  for (const line of resolved) {
    if (line.source === "none" && line.gap == null) {
      line.gap = "Shipping invoice not logged.";
    }
    if (line.gap) line.gap = nameShippingGap(line.gap, line.shipmentNumber);
  }

  return resolved;
}

function averageShipping(
  lines: ResolvedShippingLine[],
  asOf: string,
): { perPiece: number | null; gap: string | null; duplicate: boolean; label: string } {
  const relevant = lines.filter(
    (line) => line.quantity > 0 && onOrBefore(line.deliveryDate, asOf),
  );
  if (relevant.length === 0) {
    return {
      perPiece: null,
      gap: "No shipment of this part on or before this run.",
      duplicate: false,
      label: "No shipment of this part on or before this run.",
    };
  }
  const pending = relevant.filter((line) => line.source === "pending");
  const priced = relevant.filter((line) => line.source !== "pending");
  if (priced.length === 0 && pending.length > 0) {
    const numbers = [...new Set(pending.map((line) => line.shipmentNumber))].join(", ");
    return {
      perPiece: null,
      gap: null,
      duplicate: false,
      label: `Shipping not logged yet (${numbers}).`,
    };
  }
  const blocked = priced.find((line) => line.gap || line.shippingIdr == null);
  if (blocked) {
    return {
      perPiece: null,
      gap: blocked.gap,
      duplicate: priced.some((line) => line.duplicate),
      label: blocked.gap ?? "Shipping is incomplete.",
    };
  }
  const qty = priced.reduce((sum, line) => sum + line.quantity, 0);
  const idr = priced.reduce((sum, line) => sum + (line.shippingIdr ?? 0), 0);
  const duplicate = priced.some((line) => line.duplicate);
  const source = priced.some((line) => line.source === "payment_request")
    ? "shipping payment request"
    : "historical shipping invoice";
  const duplicateNote = duplicate
    ? " A historical invoice was also logged; the payment request was used."
    : "";
  return {
    perPiece: qty > 0 ? roundMoney(idr / qty) : null,
    gap: null,
    duplicate,
    label:
      idr === 0
        ? "No shipping charge."
        : `Shipping from the ${source}, split by gross weight.${duplicateNote}`,
  };
}

function localDeliveryNote(poLineId: string, lines: ResolvedShippingLine[]): string | undefined {
  const numbers = [
    ...new Set(
      lines
        .filter((line) => line.poLineId === poLineId && line.source === "pending")
        .map((line) => line.shipmentNumber),
    ),
  ];
  if (numbers.length === 0) return undefined;
  return `Shipping not logged yet (${numbers.join(", ")}).`;
}

interface LineEconomics {
  perPiece: number | null;
  basis: CostBasis;
  surveyor: CostCell;
  receipts: ReceiptInput[];
}

function lineEconomics(world: LandedWorld): Map<string, LineEconomics> {
  const out = new Map<string, LineEconomics>();
  for (const po of world.pos) {
    const goods = poGoodsCost({
      currency: po.currency,
      invoiceTotal: po.invoiceTotal,
      pphAmount: po.pphAmount,
      lines: po.lines.map((line) => ({
        id: line.id,
        costQty: line.costQty,
        unitCost: line.unitCost,
      })),
      payments: po.payments,
    });
    const packagingQty = po.lines.reduce((sum, line) => {
      const sku = world.skus.find((row) => row.id === line.skuId);
      return sku?.isPackaging ? sum + Math.max(0, line.qtyOrdered) : sum;
    }, 0);
    const fallbackQty = po.lines.reduce(
      (sum, line) => sum + Math.max(0, line.qtyOrdered),
      0,
    );
    const surveyor = surveyorPerPiece({
      amount: po.surveyorAmount,
      currency: po.surveyorCurrency,
      exchangeRate: po.surveyorExchangeRate,
      packagingQty,
      fallbackQty,
    });
    for (const line of po.lines) {
      const sku = world.skus.find((row) => row.id === line.skuId);
      const applySurveyor = sku?.isPackaging || packagingQty === 0;
      out.set(line.id, {
        perPiece: goods.perPiece[line.id] ?? null,
        basis: goods.totalIdr == null ? goods.basis : goods.basis,
        surveyor: applySurveyor
          ? surveyor
          : cell(0, "none", "Surveyor is charged on the packaging lines."),
        receipts: line.receipts,
      });
    }
  }
  return out;
}

function takeLotsUntil<T extends { qty: number }>(lots: T[], coverQty: number): T[] {
  const chosen: T[] = [];
  let covered = 0;
  for (const lot of lots) {
    chosen.push(lot);
    covered += lot.qty;
    if (covered >= coverQty) break;
  }
  return chosen;
}

function weightedReceiptAverage(
  rows: Array<{ perPiece: number | null; basis: CostBasis; qty: number }>,
): { perPiece: number | null; basis: CostBasis } {
  const usable = rows.filter((row) => row.perPiece != null && row.qty > 0);
  if (usable.length === 0) return { perPiece: null, basis: "gap" };
  const qty = usable.reduce((sum, row) => sum + row.qty, 0);
  const idr = usable.reduce((sum, row) => sum + (row.perPiece ?? 0) * row.qty, 0);
  const basis: CostBasis = usable.some((row) => row.basis === "not_fully_paid")
    ? "not_fully_paid"
    : usable.some((row) => row.basis === "not_paid")
      ? "not_paid"
      : usable.some((row) => row.basis === "missing_fx")
        ? "missing_fx"
        : "paid";
  return { perPiece: qty > 0 ? roundMoney(idr / qty) : null, basis };
}

function poOfLine(
  world: LandedWorld,
  lineId: string,
): { po: LandedPo; line: LandedPoLine } | null {
  for (const po of world.pos) {
    const line = po.lines.find((item) => item.id === lineId);
    if (line) return { po, line };
  }
  return null;
}

/** The line's own unit price in rupiah. A zero price stays zero. */
function packagingUnitPrice(
  po: LandedPo,
  line: LandedPoLine,
): { perPiece: number | null; basis: CostBasis } {
  const unit = Number.isFinite(line.unitCost) && line.unitCost > 0 ? line.unitCost : 0;
  const paid = po.payments.some((payment) => payment.amount > 0);
  const basis: CostBasis = paid ? "paid" : "not_paid";
  if (unit === 0) return { perPiece: 0, basis };
  const currency = po.currency || "IDR";
  if (currency === "IDR") return { perPiece: roundMoney(unit), basis };
  let amount = 0;
  let idr = 0;
  for (const payment of po.payments) {
    if (!(payment.amount > 0) || payment.exchangeRate == null || !(payment.exchangeRate > 0)) {
      continue;
    }
    amount += payment.amount;
    idr += payment.amount * payment.exchangeRate;
  }
  if (!(amount > 0)) return { perPiece: null, basis: "missing_fx" };
  return { perPiece: roundMoney(unit * (idr / amount)), basis };
}

function partPurchase(
  skuId: string,
  asOf: string,
  world: LandedWorld,
  coverQty: number | null,
): CostCell {
  const lots: Array<{
    perPiece: number | null;
    basis: CostBasis;
    qty: number;
    date: string;
    poNumber: string;
  }> = [];
  const unreceived: Array<{ perPiece: number | null; basis: CostBasis; qty: number }> = [];
  for (const po of world.pos) {
    for (const line of po.lines) {
      if (line.skuId !== skuId) continue;
      const price = packagingUnitPrice(po, line);
      const received = line.receipts.filter(
        (receipt) => receipt.qty > 0 && onOrBefore(receipt.date, asOf),
      );
      if (received.length === 0) {
        unreceived.push({
          perPiece: price.perPiece,
          basis: price.basis,
          qty: line.costQty,
        });
        continue;
      }
      for (const receipt of received) {
        lots.push({
          perPiece: price.perPiece,
          basis: price.basis,
          qty: receipt.qty,
          date: receipt.date,
          poNumber: po.number,
        });
      }
    }
  }
  const newestFirst = [...lots].sort((a, b) => b.date.localeCompare(a.date));
  const covering =
    coverQty != null && coverQty > 0
      ? takeLotsUntil(newestFirst, coverQty)
      : newestFirst;
  const rows = covering.map((lot) => ({
    perPiece: lot.perPiece,
    basis: lot.basis,
    qty: lot.qty,
    received: true,
  }));
  const receivedRows = rows;
  const chosen = receivedRows.length > 0 ? receivedRows : unreceived.map((row) => ({ ...row, received: false }));
  if (chosen.length === 0 || chosen.every((row) => row.perPiece == null)) {
    const missing = chosen.find((row) => row.basis === "missing_fx");
    return cell(
      null,
      missing ? "missing_fx" : "gap",
      missing
        ? "This part's order has no exchange rate."
        : "No purchase cost for this part.",
    );
  }
  const averaged = weightedReceiptAverage(chosen);
  const received = receivedRows.length > 0;
  const basisLabel =
    averaged.basis === "not_fully_paid"
      ? "Not fully paid."
      : averaged.basis === "not_paid"
        ? "Not paid. Using the order price."
        : "Paid.";
  const poNumbers = [...new Set(covering.map((lot) => lot.poNumber))].join(", ");
  const timing = !received
    ? "No receipt of this part by the run date. Using the order price."
    : coverQty != null && coverQty > 0
      ? `Pieces named on the delivery note, costed from ${poNumbers || "the newest receipts"} received on or before ${asOf}.`
      : `Average of this part received on or before ${asOf}.`;
  return cell(
    averaged.perPiece,
    averaged.basis,
    `${timing} ${basisLabel} Uses the purchase order unit price.`,
  );
}

function partSurveyor(
  skuId: string,
  asOf: string,
  economics: Map<string, LineEconomics>,
  world: LandedWorld,
): CostCell {
  const cells: CostCell[] = [];
  const weights: number[] = [];
  for (const po of world.pos) {
    for (const line of po.lines) {
      if (line.skuId !== skuId) continue;
      const cost = economics.get(line.id);
      if (!cost) continue;
      const received = line.receipts
        .filter((receipt) => receipt.qty > 0 && onOrBefore(receipt.date, asOf))
        .reduce((sum, receipt) => sum + receipt.qty, 0);
      cells.push(cost.surveyor);
      weights.push(received > 0 ? received : line.costQty);
    }
  }
  if (cells.length === 0) return cell(0, "none", "No surveyor fee on this part.");
  if (cells.some((item) => item.idrPerPiece == null)) {
    return cells.find((item) => item.idrPerPiece == null)!;
  }
  const qty = weights.reduce((sum, value) => sum + value, 0);
  const idr = cells.reduce(
    (sum, item, index) => sum + (item.idrPerPiece ?? 0) * (weights[index] ?? 0),
    0,
  );
  const perPiece = qty > 0 ? roundMoney(idr / qty) : 0;
  return cell(
    perPiece,
    perPiece > 0 ? "paid" : "none",
    perPiece > 0
      ? "Surveyor fee divided by the packaging pieces on the part's order."
      : "No surveyor fee on this part.",
  );
}

function formulaKey(formula: LandedFormula): string {
  return formula.extractId || formula.extractSkuId;
}

function formulaSkuIds(formula: LandedFormula): Set<string> {
  const ids = formula.purchaseSkuIds?.length
    ? formula.purchaseSkuIds
    : [formula.extractSkuId];
  return new Set(ids);
}

function formulaTokens(formula: LandedFormula): Set<string> {
  const tokens = new Set(
    (formula.matchTokens ?? [formula.extractName]).map((token) =>
      token.trim().toLowerCase().replace(/\s+/g, " "),
    ),
  );
  tokens.delete("");
  return tokens;
}

function formulasAt(productSkuId: string, asOf: string, world: LandedWorld): LandedFormula[] {
  const chosen = new Map<string, LandedFormula>();
  for (const formula of world.formulas) {
    if (formula.productSkuId !== productSkuId) continue;
    const from = formula.effectiveFrom ?? "2000-01-01";
    if (from > asOf) continue;
    const key = formulaKey(formula);
    const current = chosen.get(key);
    const currentFrom = current?.effectiveFrom ?? "2000-01-01";
    if (!current || from >= currentFrom) chosen.set(key, formula);
  }
  return [...chosen.values()];
}

interface ExtractContribution {
  kg: number;
  idrPerKg: number;
  basis: CostBasis;
  poNumber: string;
  poLineId: string;
  historical?: boolean;
}

function receivedKgBy(line: LandedPoLine, asOf: string): number {
  return line.receipts
    .filter((receipt) => receipt.qty > 0 && onOrBefore(receipt.date, asOf))
    .reduce((sum, receipt) => sum + receipt.qty, 0);
}

function extractContributions(
  skuIds: Set<string>,
  asOf: string,
  economics: Map<string, LineEconomics>,
  world: LandedWorld,
): { rows: ExtractContribution[]; purchased: boolean } {
  const rows: ExtractContribution[] = [];
  let purchased = false;
  for (const po of world.pos) {
    if (po.orderDate && po.orderDate > asOf) continue;
    for (const line of po.lines) {
      if (!skuIds.has(line.skuId)) continue;
      purchased = true;
      const cost = economics.get(line.id);
      if (!cost || cost.perPiece == null || !(line.costQty > 0)) continue;
      const kg = receivedKgBy(line, asOf);
      if (!(kg > 0)) continue;
      rows.push({
        kg,
        idrPerKg: cost.perPiece,
        basis: cost.basis,
        poNumber: po.number,
        poLineId: line.id,
      });
    }
  }
  return { rows, purchased };
}

function historicalIdr(purchase: HistoricalExtractPurchase): number | null {
  if (!(purchase.kg > 0) || !(purchase.amount >= 0)) return null;
  const currency = purchase.currency || "IDR";
  if (currency === "IDR") return purchase.amount;
  if (purchase.exchangeRate != null && purchase.exchangeRate > 0) {
    return purchase.amount * purchase.exchangeRate;
  }
  return null;
}

function historicalExtractRows(
  extractId: string | undefined,
  asOf: string,
  world: LandedWorld,
): ExtractContribution[] {
  if (!extractId) return [];
  const rows: ExtractContribution[] = [];
  for (const purchase of world.historicalExtractPurchases ?? []) {
    if (purchase.extractId !== extractId || purchase.purchasedOn > asOf) continue;
    const idr = historicalIdr(purchase);
    if (idr == null) continue;
    rows.push({
      kg: purchase.kg,
      idrPerKg: roundMoney(idr / purchase.kg),
      basis: "paid",
      poNumber: `Historical ${purchase.supplierName}`,
      poLineId: purchase.id,
      historical: true,
    });
  }
  return rows;
}

function averageExtractRate(
  rows: ExtractContribution[],
  name: string,
  asOf: string,
  purchased: boolean,
): { rate: number | null; label: string } {
  if (rows.length === 0) {
    return {
      rate: null,
      label: purchased
        ? `${name} had not been received by ${asOf}.`
        : `${name} has not been purchased.`,
    };
  }
  const kg = rows.reduce((sum, row) => sum + row.kg, 0);
  const idr = rows.reduce((sum, row) => sum + row.idrPerKg * row.kg, 0);
  const unpaid = rows.every((row) => row.basis === "not_paid");
  return {
    rate: roundMoney(idr / kg),
    label: unpaid
      ? `Not paid. ${name} uses the order price per kilogram received on or before ${asOf}.`
      : `Average of ${name} purchases received on or before ${asOf}.`,
  };
}

function sourcingFor(
  fgPoLineId: string,
  poId: string,
  formula: LandedFormula,
  world: LandedWorld,
): "fti" | "manufacturer" | "unknown" {
  const key = formulaKey(formula);
  const choice = (world.extractSourcing ?? []).find(
    (row) => row.fgPoLineId === fgPoLineId && row.extractKey === key,
  );
  if (choice) return choice.source;
  const tokens = formulaTokens(formula);
  const delivered = (world.extractDeliveries ?? []).some(
    (hint) =>
      hint.poId === poId &&
      hint.tokens.some((token) => tokens.has(token.trim().toLowerCase().replace(/\s+/g, " "))),
  );
  return delivered ? "fti" : "unknown";
}

function costOneExtract(
  formula: LandedFormula,
  fgPoLineId: string,
  poId: string,
  asOf: string,
  economics: Map<string, LineEconomics>,
  world: LandedWorld,
): ExtractDrill {
  const name = formula.extractName;
  const source = sourcingFor(fgPoLineId, poId, formula, world);
  if (source === "unknown") {
    return {
      extractSkuId: formulaKey(formula),
      name,
      kgPerUnit: formula.kgPerUnit,
      ratePerKg: null,
      idrPerPiece: null,
      label: `Choose whether FTI or the manufacturer supplied ${name}.`,
    };
  }
  if (source === "manufacturer") {
    return {
      extractSkuId: formulaKey(formula),
      name,
      kgPerUnit: formula.kgPerUnit,
      ratePerKg: 0,
      idrPerPiece: 0,
      label: "Included in manufacturer price.",
    };
  }

  const skuIds = formulaSkuIds(formula);
  const poContributions = extractContributions(skuIds, asOf, economics, world);
  const historicalRows = historicalExtractRows(formula.extractId, asOf, world);
  const rows = [...poContributions.rows, ...historicalRows];
  const purchased =
    poContributions.purchased ||
    (world.historicalExtractPurchases ?? []).some(
      (purchase) => purchase.extractId === formula.extractId,
    );
  const knownLots = (world.extractAllocations ?? []).filter((row) => row.fgPoLineId === fgPoLineId);
  const allocatedToThisExtract = knownLots.filter((row) => {
    if (row.extractPoLineId) {
      for (const po of world.pos) {
        const line = po.lines.find((item) => item.id === row.extractPoLineId);
        if (line && skuIds.has(line.skuId)) return true;
      }
    }
    if (row.historicalPurchaseId && formula.extractId) {
      return (world.historicalExtractPurchases ?? []).some(
        (purchase) =>
          purchase.id === row.historicalPurchaseId && purchase.extractId === formula.extractId,
      );
    }
    return false;
  });

  if (allocatedToThisExtract.length > 0) {
    let kg = 0;
    let idr = 0;
    const numbers = new Set<string>();
    for (const allocation of allocatedToThisExtract) {
      const lot = rows.find(
        (row) =>
          row.poLineId === allocation.extractPoLineId ||
          row.poLineId === allocation.historicalPurchaseId,
      );
      const historical = (world.historicalExtractPurchases ?? []).find(
        (purchase) => purchase.id === allocation.historicalPurchaseId,
      );
      const historicalTotal = historical ? historicalIdr(historical) : null;
      const fallback = allocation.extractPoLineId
        ? world.pos
            .flatMap((po) => po.lines.map((line) => ({ po, line })))
            .find((item) => item.line.id === allocation.extractPoLineId)
        : undefined;
      const cost = fallback ? economics.get(fallback.line.id) : undefined;
      if (!lot && historicalTotal == null && (!cost || cost.perPiece == null)) {
        return {
          extractSkuId: formulaKey(formula),
          name,
          kgPerUnit: formula.kgPerUnit,
          ratePerKg: null,
          idrPerPiece: null,
          label: `${name} is allocated from a lot with no price.`,
        };
      }
      const rate =
        lot?.idrPerKg ??
        (historical && historicalTotal != null ? historicalTotal / historical.kg : cost?.perPiece ?? 0);
      kg += allocation.kg;
      idr += rate * allocation.kg;
      numbers.add(
        lot?.poNumber ??
          (historical ? `Historical ${historical.supplierName}` : fallback?.po.number ?? "a purchase"),
      );
    }
    const rate = kg > 0 ? roundMoney(idr / kg) : null;
    return {
      extractSkuId: formulaKey(formula),
      name,
      kgPerUnit: formula.kgPerUnit,
      ratePerKg: rate,
      idrPerPiece: rate == null ? null : roundMoney(rate * formula.kgPerUnit),
      label: `Allocated from ${[...numbers].join(", ")}.`,
    };
  }

  const average = averageExtractRate(rows, name, asOf, purchased);
  const historicalNote = rows.some((row) => row.historical) ? " Includes a historical purchase." : "";
  return {
    extractSkuId: formulaKey(formula),
    name,
    kgPerUnit: formula.kgPerUnit,
    ratePerKg: average.rate,
    idrPerPiece: average.rate == null ? null : roundMoney(average.rate * formula.kgPerUnit),
    label: `${average.label}${historicalNote}`,
  };
}

function piecesOf(line: LandedPoLine): number {
  return line.receipts.reduce((sum, receipt) => sum + (receipt.qty > 0 ? receipt.qty : 0), 0);
}

function packagingSkuIdOf(poLineId: string, world: LandedWorld): string | null {
  for (const po of world.pos) {
    const line = po.lines.find((row) => row.id === poLineId);
    if (line) return line.skuId;
  }
  return null;
}

function shipmentLineById(world: LandedWorld, shipmentItemId: string): {
  shipmentNumber: string;
  quantity: number;
} | null {
  for (const shipment of world.shipments) {
    const line = shipment.lines.find((row) => shipmentLineId(row) === shipmentItemId);
    if (line) return { shipmentNumber: shipment.number, quantity: line.quantity };
  }
  return null;
}

function sourceShippingPerPiece(
  alloc: PackagingAllocation,
  shipping: ResolvedShippingLine[],
): { perPiece: number | null; gap: string | null } {
  if (alloc.shipmentItemId) {
    const row = shipping.find((line) => line.shipmentItemId === alloc.shipmentItemId);
    if (!row) return { perPiece: null, gap: "Allocated shipment line was not found." };
    if (row.gap || row.shippingIdr == null) {
      return { perPiece: null, gap: row.gap ?? "Shipping is incomplete." };
    }
    return {
      perPiece: row.quantity > 0 ? roundMoney(row.shippingIdr / row.quantity) : null,
      gap: null,
    };
  }
  const rows = shipping.filter((line) => line.poLineId === alloc.packagingPoLineId);
  if (rows.length === 0) {
    return { perPiece: null, gap: "Shipping invoice not logged for this packaging line." };
  }
  const blocked = rows.find((line) => line.gap || line.shippingIdr == null);
  if (blocked) return { perPiece: null, gap: blocked.gap };
  const qty = rows.reduce((sum, line) => sum + line.quantity, 0);
  const idr = rows.reduce((sum, line) => sum + (line.shippingIdr ?? 0), 0);
  return { perPiece: qty > 0 ? roundMoney(idr / qty) : null, gap: null };
}

function bufferLabel(alloc: PackagingAllocation, world: LandedWorld): string {
  const allocations = world.allocations ?? [];
  if (alloc.shipmentItemId) {
    const source = shipmentLineById(world, alloc.shipmentItemId);
    const used = allocations
      .filter((row) => row.shipmentItemId === alloc.shipmentItemId)
      .reduce((sum, row) => sum + row.qty, 0);
    if (!source) return `${alloc.qty} pieces from a shipment line`;
    const left = roundMoney(source.quantity - used);
    return `${alloc.qty} pieces from shipment ${source.shipmentNumber}. ${left} pieces remain as buffer`;
  }
  let cap = 0;
  let poNumber = "";
  for (const po of world.pos) {
    const line = po.lines.find((row) => row.id === alloc.packagingPoLineId);
    if (!line) continue;
    poNumber = po.number;
    const received = line.receipts.reduce((sum, receipt) => sum + receipt.qty, 0);
    cap = received > 0 ? received : line.qtyOrdered;
  }
  const used = allocations
    .filter((row) => row.packagingPoLineId === alloc.packagingPoLineId)
    .reduce((sum, row) => sum + row.qty, 0);
  return `${alloc.qty} pieces from ${poNumber || "the packaging order"}. ${roundMoney(cap - used)} pieces remain as buffer`;
}

function partFromAllocations(
  batchLineId: string,
  packagingSkuId: string,
  economics: Map<string, LineEconomics>,
  shipping: ResolvedShippingLine[],
  world: LandedWorld,
): { purchase: CostCell; shipping: CostCell; surveyor: CostCell; detail: string } | null {
  const allocs = (world.allocations ?? []).filter(
    (alloc) =>
      alloc.fgPoLineId === batchLineId &&
      packagingSkuIdOf(alloc.packagingPoLineId, world) === packagingSkuId,
  );
  if (allocs.length === 0) return null;

  let qty = 0;
  let purchase = 0;
  let survey = 0;
  let shippingSum = 0;
  let shipGap: string | null = null;
  let basis: CostBasis = "paid";
  for (const alloc of allocs) {
    const found = poOfLine(world, alloc.packagingPoLineId);
    const price = found ? packagingUnitPrice(found.po, found.line) : null;
    const cost = economics.get(alloc.packagingPoLineId);
    if (!price || price.perPiece == null) {
      return {
        purchase: cell(
          null,
          cost?.basis === "missing_fx" ? "missing_fx" : "gap",
          "Allocated packaging line has no purchase cost.",
        ),
        shipping: cell(null, "gap", "Allocated packaging line has no purchase cost."),
        surveyor: cell(null, "gap", "Allocated packaging line has no purchase cost."),
        detail: "An allocation points at a packaging line with no cost.",
      };
    }
    const ship = sourceShippingPerPiece(alloc, shipping);
    qty += alloc.qty;
    purchase += price.perPiece * alloc.qty;
    survey += (cost?.surveyor.idrPerPiece ?? 0) * alloc.qty;
    if (ship.gap || ship.perPiece == null) shipGap = ship.gap ?? "Shipping is incomplete.";
    else shippingSum += ship.perPiece * alloc.qty;
    if (price.basis === "not_paid" || price.basis === "missing_fx") basis = price.basis;
  }
  if (!(qty > 0)) return null;
  const phrases = allocs.map((alloc) => bufferLabel(alloc, world)).join("; ");
  return {
    purchase: cell(
      roundMoney(purchase / qty),
      basis,
      "Purchase order unit price of the allocated packaging line. Splitting the line does not change that price.",
    ),
    shipping: cell(
      shipGap ? null : roundMoney(shippingSum / qty),
      shipGap ? "gap" : "paid",
      shipGap ??
        "Shipping per piece from the allocated shipment line, by its share of gross weight.",
    ),
    surveyor: cell(
      roundMoney(survey / qty),
      roundMoney(survey / qty) > 0 ? "paid" : "none",
      roundMoney(survey / qty) > 0
        ? "Surveyor per piece from the allocated packaging order."
        : "No surveyor fee on the allocated packaging order.",
    ),
    detail: `Allocated to this run: ${phrases}.`,
  };
}

export function buildLandedCosts(world: LandedWorld): ProductLandedCost[] {
  const skuById = new Map(world.skus.map((sku) => [sku.id, sku]));
  const lineSku = new Map<string, string>();
  const linePo = new Map<string, string>();
  for (const po of world.pos) {
    for (const line of po.lines) {
      lineSku.set(line.id, line.skuId);
      linePo.set(line.id, po.id);
    }
  }
  const economics = lineEconomics(world);
  const shipping = resolveShipping(world, lineSku, linePo);
  const fgLinesByPo: Record<string, SkuRef[]> = {};
  for (const po of world.pos) {
    const fg = po.lines
      .map((line) => skuById.get(line.skuId))
      .filter((sku): sku is LandedWorld["skus"][number] => !!sku && !sku.isPackaging && !sku.isExtract)
      .map((sku) => ({ id: sku.id, code: sku.code, name: sku.name }));
    if (fg.length > 0) fgLinesByPo[po.id] = fg;
  }
  const parts: Record<string, SkuRef> = {};
  for (const sku of world.skus) {
    if (sku.isPackaging) parts[sku.id] = sku;
  }
  const links = matchDeliveryNotes({
    notes: world.deliveryNotes,
    fgLinesByPo,
    bom: world.bom,
    parts,
  });

  const products = new Map<string, ProductLandedCost>();

  for (const po of world.pos) {
    for (const line of po.lines) {
      const sku = skuById.get(line.skuId);
      if (!sku || sku.isPackaging || sku.isExtract) continue;
      const recipe = world.bom.filter((row) => row.productSkuId === sku.id);
      const kind: BatchCost["kind"] = recipe.length > 0 ? "filling_run" : "bought_complete";
      const pieces = piecesOf(line);
      const receiptDates = [...new Set(line.receipts.map((receipt) => receipt.date))].sort();
      const asOf = receiptDates.length > 0 ? receiptDates[receiptDates.length - 1]! : null;
      const own = economics.get(line.id);

      let purchase = cell(null, "gap", "No cost yet.");
      let shippingCell = cell(null, "gap", "No cost yet.");
      let surveyor = cell(0, "none", "No surveyor fee.");
      let filling = cell(0, "none", "Bought complete, so there is no filling fee.");
      const partDrills: PartDrill[] = [];
      let shippingDuplicate = false;

      if (!asOf || !(pieces > 0)) {
        purchase = cell(null, "gap", "This run has not been received.");
        shippingCell = cell(null, "gap", "This run has not been received.");
        filling = cell(null, "gap", "This run has not been received.");
      } else if (kind === "filling_run") {
        const ownPerReceived =
          own?.perPiece != null && own.perPiece >= 0 && line.costQty > 0
            ? roundMoney((own.perPiece * line.costQty) / pieces)
            : null;
        filling = cell(
          ownPerReceived,
          own?.basis ?? "gap",
          ownPerReceived == null
            ? "Filling fee is missing an exchange rate."
            : `Filling fee for this run divided by ${pieces} pieces received.`,
        );

        const partCells: { purchase: CostCell; shipping: CostCell; surveyor: CostCell }[] = [];
        for (const row of recipe) {
          const part = skuById.get(row.packagingSkuId);
          const partLinks = links.filter(
            (link) =>
              link.fgSkuId === sku.id &&
              link.packagingSkuId === row.packagingSkuId &&
              link.deliveryDate &&
              world.deliveryNotes.some(
                (note) => note.dnNumber === link.dnNumber && note.poId === po.id,
              ),
          );
          const linked = partLinks.length > 0;
          const coverQty = partLinks.reduce((sum, link) => sum + link.pcs, 0);
          const allocated = partFromAllocations(
            line.id,
            row.packagingSkuId,
            economics,
            shipping,
            world,
          );
          const purchasePart = allocated
            ? allocated.purchase
            : partPurchase(
                row.packagingSkuId,
                asOf,
                world,
                linked && coverQty > 0 ? coverQty : null,
              );
          const shipLines = shipping.filter((item) => item.skuId === row.packagingSkuId);
          const ship = averageShipping(shipLines, asOf);
          if (ship.duplicate) shippingDuplicate = true;
          const shipCell = allocated
            ? allocated.shipping
            : cell(
                ship.perPiece,
                ship.perPiece == null
                  ? ship.gap?.includes("exchange")
                    ? "missing_fx"
                    : "gap"
                  : "paid",
                ship.label,
              );
          const surveyPart = allocated
            ? allocated.surveyor
            : partSurveyor(row.packagingSkuId, asOf, economics, world);
          const qty = row.qtyPerUnit > 0 ? row.qtyPerUnit : 1;
          const scaled = (item: CostCell): CostCell =>
            item.idrPerPiece == null
              ? item
              : { ...item, idrPerPiece: roundMoney(item.idrPerPiece * qty) };
          partCells.push({
            purchase: scaled(purchasePart),
            shipping: scaled(shipCell),
            surveyor: scaled(surveyPart),
          });
          const dnList = [...new Set(partLinks.map((link) => link.dnNumber))].join(", ");
          const linkKind: PartDrill["link"] = allocated
            ? "allocation"
            : linked
              ? "delivery_note"
              : "average";
          partDrills.push({
            skuId: row.packagingSkuId,
            skuCode: part?.code ?? "",
            skuName: part?.name ?? "",
            qtyPerUnit: qty,
            purchase: scaled(purchasePart),
            shipping: scaled(shipCell),
            surveyor: scaled(surveyPart),
            link: linkKind,
            linkDetail: allocated
              ? allocated.detail
              : linked
                ? `Delivery note ${dnList} ties this part to this run. ${purchasePart.label}`
                : `No delivery note links this part to this run. ${purchasePart.label}`,
          });
        }
        purchase = sumPieceCells(
          partCells.map((item) => item.purchase),
          cell(0, "none", "This product has no packaging cost."),
        );
        shippingCell = sumPieceCells(
          partCells.map((item) => item.shipping),
          cell(0, "none", "This product has no shipping."),
        );
        surveyor = sumPieceCells(
          partCells.map((item) => item.surveyor),
          cell(0, "none", "No surveyor fee."),
        );
      } else {
        purchase = {
          ...cell(
            own?.perPiece ?? null,
            own?.basis ?? "gap",
            own?.basis === "not_paid"
              ? "Not paid. Using the order price."
              : own?.basis === "not_fully_paid"
                ? "Not fully paid. Deposit scaled up to the order value."
                : own?.basis === "missing_fx"
                  ? "No exchange rate on this order."
                  : "Manufacturer price.",
          ),
          note: "Manufacturer price",
        };
        const ownShip = averageShipping(
          shipping.filter((item) => item.poLineId === line.id),
          asOf,
        );
        shippingDuplicate = ownShip.duplicate;
        shippingCell = cell(
          ownShip.label.startsWith("Shipping not logged yet") ? null : ownShip.perPiece,
          ownShip.label.startsWith("Shipping not logged yet")
            ? "pending"
            : ownShip.perPiece == null
              ? "gap"
              : "paid",
          ownShip.label,
        );
        surveyor = own?.surveyor ?? cell(0, "none", "No surveyor fee.");
      }

      const formulas = asOf ? formulasAt(sku.id, asOf, world) : formulasAt(sku.id, "9999-12-31", world);
      const extracts: ExtractDrill[] = formulas.map((formula) => {
        if (!asOf) {
          return {
            extractSkuId: formulaKey(formula),
            name: formula.extractName,
            kgPerUnit: formula.kgPerUnit,
            ratePerKg: null,
            idrPerPiece: null,
            label: "This run has not been received.",
          };
        }
        return costOneExtract(formula, line.id, po.id, asOf, economics, world);
      });
      const extract = formulas.length === 0
        ? cell(0, "none", "No extract formula for this product.")
        : sumPieceCells(
            extracts.map((item) =>
              cell(
                item.idrPerPiece,
                item.idrPerPiece == null ? "gap" : item.label.startsWith("Not paid") ? "not_paid" : "paid",
                item.label,
              ),
            ),
            cell(null, "gap", "Extract cost is missing."),
          );

      const deliveryNote = localDeliveryNote(line.id, shipping);
      if (deliveryNote && shippingCell.basis !== "pending") {
        shippingCell = { ...shippingCell, note: deliveryNote };
      }

      const components = [purchase, shippingCell, surveyor, extract, filling];
      const landed = components.some(
        (item) => item.basis !== "pending" && item.idrPerPiece == null,
      )
        ? null
        : roundMoney(
            components.reduce(
              (sum, item) => sum + (item.basis === "pending" ? 0 : (item.idrPerPiece ?? 0)),
              0,
            ),
          );

      const batch: BatchCost = {
        id: line.id,
        poId: po.id,
        poNumber: po.number,
        supplierName: po.supplierName,
        kind,
        receiptDates,
        asOf,
        piecesReceived: pieces,
        purchase,
        shipping: shippingCell,
        surveyor,
        extract,
        filling,
        landedPerPiece: landed,
        parts: partDrills,
        extracts,
        shippingDuplicate,
      };

      const product = products.get(sku.id) ?? {
        skuId: sku.id,
        skuCode: sku.code,
        skuName: sku.name,
        batches: [],
        weightedAveragePerPiece: null,
        weightedPieces: 0,
        incompleteBatches: 0,
      };
      product.batches.push(batch);
      products.set(sku.id, product);
    }
  }

  const result = [...products.values()];
  for (const product of result) {
    product.batches.sort((a, b) => (a.asOf ?? "").localeCompare(b.asOf ?? "") || a.poNumber.localeCompare(b.poNumber));
    const complete = product.batches.filter(
      (batch) => batch.landedPerPiece != null && batch.piecesReceived > 0,
    );
    product.incompleteBatches = product.batches.length - complete.length;
    const pieces = complete.reduce((sum, batch) => sum + batch.piecesReceived, 0);
    product.weightedPieces = pieces;
    product.weightedAveragePerPiece =
      pieces > 0
        ? roundMoney(
            complete.reduce(
              (sum, batch) => sum + (batch.landedPerPiece ?? 0) * batch.piecesReceived,
              0,
            ) / pieces,
          )
        : null;
  }
  result.sort((a, b) => a.skuCode.localeCompare(b.skuCode));
  return result;
}
