import { NextResponse } from "next/server";
import { requireWriteRole } from "@/lib/auth";
import {
  deleteShippingInvoice,
  parseShippingAmount,
  updateShippingInvoice,
} from "@/lib/db/shipping-invoices";
import { errorMessage } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

async function readPayload(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    return {
      input: {
        shipment_id: String(form.get("shipment_id") ?? ""),
        po_id: String(form.get("po_id") ?? ""),
        invoice_number: String(form.get("invoice_number") ?? ""),
        invoice_date: String(form.get("invoice_date") ?? ""),
        vendor_name: String(form.get("vendor_name") ?? ""),
        amount: parseShippingAmount(form.get("amount")),
        currency: String(form.get("currency") ?? "IDR"),
        exchange_rate: form.get("exchange_rate")
          ? Number(form.get("exchange_rate"))
          : null,
        notes: String(form.get("notes") ?? ""),
      },
      file: file instanceof File && file.size > 0 ? file : null,
      removeFile: form.get("remove_file") === "true",
    };
  }
  const body = await request.json();
  return {
    input: {
      shipment_id: body.shipment_id ?? null,
      po_id: body.po_id ?? null,
      invoice_number: String(body.invoice_number ?? ""),
      invoice_date: String(body.invoice_date ?? ""),
      vendor_name: String(body.vendor_name ?? ""),
      amount: parseShippingAmount(body.amount),
      currency: String(body.currency ?? "IDR"),
      exchange_rate:
        body.exchange_rate == null || body.exchange_rate === ""
          ? null
          : Number(body.exchange_rate),
      notes: body.notes ?? null,
    },
    file: null,
    removeFile: Boolean(body.remove_file),
  };
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const denied = await requireWriteRole();
    if (denied) return denied;
    const { id } = await params;
    const { input, file, removeFile } = await readPayload(request);
    const invoice = await updateShippingInvoice(
      createAdminClient(),
      id,
      input,
      file,
      removeFile,
    );
    return NextResponse.json({ invoice });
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
    await deleteShippingInvoice(createAdminClient(), id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 400 });
  }
}
