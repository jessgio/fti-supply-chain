import { NextResponse } from "next/server";
import { requireWriteRole } from "@/lib/auth";
import { updateShipmentLineWeights } from "@/lib/db/shipments";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;

    const { id } = await params;
    const body = await request.json();
    const weights = Array.isArray(body?.weights) ? body.weights : [];
    if (weights.length === 0) {
      return NextResponse.json(
        { error: "Enter a gross weight for at least one line." },
        { status: 400 },
      );
    }

    const shipment = await updateShipmentLineWeights(
      createAdminClient(),
      id,
      weights.map((row: { shipment_item_id?: string; gross_weight_kg?: unknown }) => ({
        shipment_item_id: String(row.shipment_item_id ?? ""),
        gross_weight_kg:
          row.gross_weight_kg == null || row.gross_weight_kg === ""
            ? null
            : Number(row.gross_weight_kg),
      })),
    );
    return NextResponse.json({ shipment });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
