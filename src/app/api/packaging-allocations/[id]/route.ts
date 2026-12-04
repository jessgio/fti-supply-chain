import { NextResponse } from "next/server";
import { requireWriteRole } from "@/lib/auth";
import {
  deletePackagingAllocation,
  updatePackagingAllocation,
} from "@/lib/db/packaging-allocations";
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
    await updatePackagingAllocation(createAdminClient(), id, Number(body.qty));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const { id } = await params;
    await deletePackagingAllocation(createAdminClient(), id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
