import { NextResponse } from "next/server";
import { requireSupplyChainAccess, requireWriteRole } from "@/lib/auth";
import {
  listExtractBatchEditor,
  saveExtractAllocation,
  saveExtractSourcing,
} from "@/lib/db/extract-allocations";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

function missingMigration(message: string): string {
  return /does not exist|schema cache/i.test(message)
    ? `${message} Apply the extract batch costing migration before using this screen.`
    : message;
}

export async function GET(request: Request) {
  try {
    const denied = await requireSupplyChainAccess();
    if (denied) return denied;
    const fgPoLineId = new URL(request.url).searchParams.get("fgPoLineId") ?? "";
    if (!fgPoLineId) {
      return NextResponse.json({ error: "A finished-good line is required." }, { status: 400 });
    }
    const editor = await listExtractBatchEditor(createAdminClient(), fgPoLineId);
    return NextResponse.json(editor);
  } catch (error) {
    return NextResponse.json({ error: missingMigration(errorMessage(error)) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const body = await request.json();
    const supabase = createAdminClient();
    if (body?.kind === "sourcing") {
      const source = String(body.source ?? "");
      if (source !== "" && source !== "fti" && source !== "manufacturer") {
        return NextResponse.json({ error: "Choose FTI or the manufacturer." }, { status: 400 });
      }
      await saveExtractSourcing(supabase, {
        fgPoLineId: String(body.fg_po_line_id ?? ""),
        extractId: String(body.extract_id ?? ""),
        source,
      });
      return NextResponse.json({ ok: true });
    }
    await saveExtractAllocation(supabase, {
      fgPoLineId: String(body.fg_po_line_id ?? ""),
      extractPoLineId: body.extract_po_line_id ? String(body.extract_po_line_id) : null,
      historicalPurchaseId: body.historical_extract_purchase_id
        ? String(body.historical_extract_purchase_id)
        : null,
      kg: Number(body.kg),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: missingMigration(errorMessage(error)) }, { status: 400 });
  }
}
