import { NextResponse } from "next/server";
import { requireWriteRole } from "@/lib/auth";
import { deleteHistoricalExtractPurchase } from "@/lib/db/historical-extract-purchases";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const { id } = await params;
    await deleteHistoricalExtractPurchase(createAdminClient(), id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
