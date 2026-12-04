import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  deletePurchaseOrder,
  getPurchaseOrder,
  updatePurchaseOrder,
  type UpdatePoLineInput,
} from "@/lib/db/procurement";
import { invalidateForecastCache } from "@/lib/forecast/cache";
import { isValidPoCurrency } from "@/lib/procurement/currencies";
import { normalizePaymentTermsInput } from "@/lib/procurement/payment-terms";
import { isIsoDate } from "@/lib/procurement/po-list-shipments";
import { errorMessage } from "@/lib/errors";
import { requireWriteRole } from "@/lib/auth";
import type { PoStatus } from "@/types/database";

const VALID_STATUSES: PoStatus[] = [
  "planned",
  "ordered",
  "in_production",
  "in_transit",
  "received",
  "cancelled",
];

function parseLines(raw: unknown): UpdatePoLineInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((l: { sku_id?: string }) => l?.sku_id)
    .map(
      (l: {
        id?: string;
        sku_id: string;
        qty_ordered: number;
        unit_cost?: number;
      }) => ({
        id: l.id,
        sku_id: l.sku_id,
        qty_ordered: Number(l.qty_ordered),
        unit_cost: l.unit_cost != null ? Number(l.unit_cost) : null,
      }),
    )
    .filter((l: UpdatePoLineInput) => l.qty_ordered > 0);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const supabase = createAdminClient();
    const purchaseOrder = await getPurchaseOrder(supabase, id);
    if (!purchaseOrder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ purchaseOrder });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;

    const { id } = await params;
    const body = await request.json();

    if (body?.currency !== undefined && !isValidPoCurrency(String(body.currency))) {
      return NextResponse.json(
        { error: "A valid currency code is required." },
        { status: 400 },
      );
    }

    const input: {
      po_number?: string;
      supplier_id?: string | null;
      status?: PoStatus;
      order_date?: string | null;
      expected_date?: string | null;
      down_payment_pct?: number;
      payment_terms?: {
        label: string;
        pct: number;
        basis?: "pct" | "amount";
        amount?: number | null;
      }[] | null;
      discount_amount?: number;
      tax_pct?: number;
      pph_pct?: number;
      other_charges?: number;
      surveyor_amount?: number | null;
      surveyor_currency?: string | null;
      surveyor_exchange_rate?: number | null;
      currency?: string;
      notes?: string | null;
      lines?: UpdatePoLineInput[];
    } = {};

    if (body?.po_number !== undefined) {
      const trimmed = String(body.po_number).trim();
      if (!trimmed) {
        return NextResponse.json(
          { error: "PO number cannot be empty." },
          { status: 400 },
        );
      }
      input.po_number = trimmed;
    }
    if (body?.supplier_id !== undefined) {
      input.supplier_id = body.supplier_id ?? null;
    }
    if (body?.status !== undefined) {
      const status = body.status as PoStatus;
      if (!VALID_STATUSES.includes(status)) {
        return NextResponse.json(
          { error: "A valid status is required." },
          { status: 400 },
        );
      }
      input.status = status;
    }
    if (body?.order_date !== undefined) {
      input.order_date = body.order_date ?? null;
    }
    if (body?.expected_date !== undefined) {
      if (body.expected_date === null || body.expected_date === "") {
        input.expected_date = null;
      } else {
        const expectedDate = String(body.expected_date).slice(0, 10);
        if (!isIsoDate(expectedDate)) {
          return NextResponse.json(
            { error: "Choose a valid date." },
            { status: 400 },
          );
        }
        input.expected_date = expectedDate;
      }
    }
    if (body?.down_payment_pct !== undefined) {
      input.down_payment_pct = Number(body.down_payment_pct);
    }
    if (body?.payment_terms !== undefined) {
      const paymentTerms = normalizePaymentTermsInput(body.payment_terms);
      if (paymentTerms.error || !paymentTerms.terms) {
        return NextResponse.json(
          { error: paymentTerms.error ?? "Payment terms are invalid." },
          { status: 400 },
        );
      }
      input.payment_terms = paymentTerms.terms;
      input.down_payment_pct = paymentTerms.terms[0]!.pct;
    }
    if (body?.discount_amount !== undefined) {
      input.discount_amount = Number(body.discount_amount);
    }
    if (body?.tax_pct !== undefined) {
      input.tax_pct = Number(body.tax_pct);
    }
    if (body?.pph_pct !== undefined) {
      input.pph_pct = Number(body.pph_pct);
    }
    if (body?.other_charges !== undefined) {
      input.other_charges = Number(body.other_charges);
    }
    if (body?.surveyor_amount !== undefined) {
      const amount =
        body.surveyor_amount == null || body.surveyor_amount === ""
          ? null
          : Number(body.surveyor_amount);
      if (amount != null && (!Number.isFinite(amount) || amount < 0)) {
        return NextResponse.json(
          { error: "Surveyor amount must be zero or more." },
          { status: 400 },
        );
      }
      input.surveyor_amount = amount;
    }
    if (body?.surveyor_currency !== undefined) {
      input.surveyor_currency = body.surveyor_currency
        ? String(body.surveyor_currency)
        : null;
    }
    if (body?.surveyor_exchange_rate !== undefined) {
      const rate =
        body.surveyor_exchange_rate == null || body.surveyor_exchange_rate === ""
          ? null
          : Number(body.surveyor_exchange_rate);
      if (rate != null && (!Number.isFinite(rate) || rate <= 0)) {
        return NextResponse.json(
          { error: "Surveyor exchange rate must be greater than zero." },
          { status: 400 },
        );
      }
      input.surveyor_exchange_rate = rate;
    }
    if (body?.currency !== undefined) {
      input.currency = String(body.currency);
    }
    if (body?.notes !== undefined) {
      input.notes = body.notes ?? null;
    }

    const lines = parseLines(body?.lines);
    if (lines !== undefined) {
      if (lines.length === 0) {
        return NextResponse.json(
          { error: "Add at least one line with a SKU and quantity." },
          { status: 400 },
        );
      }
      input.lines = lines;
    }

    if (Object.keys(input).length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update." },
        { status: 400 },
      );
    }

    const supabase = createAdminClient();
    const purchaseOrder = await updatePurchaseOrder(supabase, id, input);
    invalidateForecastCache();
    return NextResponse.json({ purchaseOrder });
  } catch (error) {
    const message = errorMessage(error);
    return NextResponse.json(
      { error: message },
      { status: poUpdateErrorStatus(message) },
    );
  }
}

function poUpdateErrorStatus(message: string): number {
  if (message === "Choose a valid date.") return 400;
  if (message.includes("Refresh and try again.")) return 409;
  return paymentTermsErrorStatus(message);
}

function paymentTermsErrorStatus(message: string): number {
  if (
    message.startsWith("Add at least one payment") ||
    message.startsWith("A purchase order can have at most") ||
    message.startsWith("Each payment") ||
    message.startsWith("Payment names") ||
    message.startsWith("Payment percents") ||
    message.startsWith("Enter a percent") ||
    message.startsWith("Enter an amount") ||
    message.startsWith("Fixed payments") ||
    message.startsWith("Payment terms must")
  ) {
    return 400;
  }
  return 500;
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;

    const { id } = await params;
    const supabase = createAdminClient();
    await deletePurchaseOrder(supabase, id);
    invalidateForecastCache();
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
