import { NextResponse } from "next/server";
import { requireSupplyChainAccess, requireWriteRole } from "@/lib/auth";
import {
  createHistoricalExtractPurchase,
  listHistoricalExtractPurchases,
} from "@/lib/db/historical-extract-purchases";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

function readForm(form: FormData) {
  return {
    extract_id: String(form.get("extract_id") ?? ""),
    supplier_name: String(form.get("supplier_name") ?? ""),
    purchased_on: String(form.get("purchased_on") ?? ""),
    kg: Number(form.get("kg")),
    amount: Number(form.get("amount")),
    currency: String(form.get("currency") ?? "IDR"),
    exchange_rate: form.get("exchange_rate") ? Number(form.get("exchange_rate")) : null,
    notes: String(form.get("notes") ?? ""),
  };
}

export async function GET() {
  try {
    const denied = await requireSupplyChainAccess();
    if (denied) return denied;
    const supabase = createAdminClient();
    const [purchases, extracts] = await Promise.all([
      listHistoricalExtractPurchases(supabase),
      supabase.from("extracts").select("id, item_no, description").order("item_no"),
    ]);
    if (extracts.error) throw extracts.error;
    return NextResponse.json({ purchases, extracts: extracts.data ?? [] });
  } catch (error) {
    const message = errorMessage(error);
    const missing = /does not exist|schema cache/i.test(message)
      ? `${message} Apply the historical extract purchase migration before using this screen.`
      : message;
    return NextResponse.json({ error: missing }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const form = await request.formData();
    const file = form.get("file");
    const purchase = await createHistoricalExtractPurchase(
      createAdminClient(),
      readForm(form),
      file instanceof File && file.size > 0 ? file : null,
    );
    return NextResponse.json({ purchase });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
