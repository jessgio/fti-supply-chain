import { NextResponse } from "next/server";
import { requireSupplyChainAccess, requireWriteRole } from "@/lib/auth";
import {
  createPackagingAllocation,
  listPackagingAllocations,
} from "@/lib/db/packaging-allocations";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET(request: Request) {
  try {
    const denied = await requireSupplyChainAccess();
    if (denied) return denied;
    const { searchParams } = new URL(request.url);
    const payload = await listPackagingAllocations(createAdminClient(), {
      shipmentId: searchParams.get("shipmentId"),
      fgPoLineId: searchParams.get("fgPoLineId"),
    });
    return NextResponse.json(payload);
  } catch (error) {
    const message = errorMessage(error);
    const missing = /does not exist|schema cache/i.test(message)
      ? `${message} Apply the packaging allocation migration before using this screen.`
      : message;
    return NextResponse.json({ error: missing }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const body = await request.json();
    await createPackagingAllocation(createAdminClient(), {
      shipment_item_id: body.shipment_item_id ?? null,
      packaging_po_line_id: body.packaging_po_line_id ?? null,
      fg_po_line_id: String(body.fg_po_line_id ?? ""),
      qty: Number(body.qty),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
