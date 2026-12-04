import type { SupabaseClient } from "@supabase/supabase-js";

const STORAGE_BUCKET = "data-uploads";
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const SELECT =
  "id, shipment_id, po_id, invoice_number, invoice_date, vendor_name, amount, currency, exchange_rate, notes, storage_path, file_name, mime_type, created_at, updated_at";

export interface ShippingInvoice {
  id: string;
  shipment_id: string | null;
  po_id: string | null;
  invoice_number: string;
  invoice_date: string;
  vendor_name: string;
  amount: number;
  currency: string;
  exchange_rate: number | null;
  notes: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShippingInvoiceInput {
  shipment_id?: string | null;
  po_id?: string | null;
  invoice_number: string;
  invoice_date: string;
  vendor_name: string;
  amount: number;
  currency: string;
  exchange_rate?: number | null;
  notes?: string | null;
}

type InvoiceRow = {
  id: string;
  shipment_id: string | null;
  po_id: string | null;
  invoice_number: string;
  invoice_date: string;
  vendor_name: string;
  amount: number;
  currency: string;
  exchange_rate: number | null;
  notes: string | null;
  storage_path: string | null;
  file_name: string | null;
  mime_type: string | null;
  created_at: string;
  updated_at: string;
};

function sanitizeFileName(name: string): string {
  return name.replace(/[^\w.\-() ]+/g, "_").slice(0, 180);
}

export function parseShippingAmount(raw: unknown): number {
  if (raw == null || (typeof raw === "string" && raw.trim() === "")) {
    throw new Error("Enter an amount. Use 0 when there is no charge.");
  }
  const amount = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Amount must be zero or more.");
  }
  return amount;
}

function cleanInput(input: ShippingInvoiceInput) {
  const shipmentId = input.shipment_id?.trim() || null;
  const poId = input.po_id?.trim() || null;
  if (!shipmentId && !poId) {
    throw new Error("Choose a shipment, a purchase order, or both.");
  }
  const invoiceNumber = input.invoice_number.trim();
  const vendorName = input.vendor_name.trim();
  if (!invoiceNumber) throw new Error("Invoice number is required.");
  if (!vendorName) throw new Error("Forwarder or vendor is required.");
  if (!input.invoice_date) throw new Error("Invoice date is required.");
  if (!Number.isFinite(input.amount) || input.amount < 0) {
    throw new Error("Amount must be zero or more.");
  }
  const currency = (input.currency || "IDR").trim().toUpperCase();
  if (!currency) throw new Error("Currency is required.");
  const rate = input.exchange_rate ?? null;
  if (currency !== "IDR" && (rate == null || !(rate > 0))) {
    throw new Error("Enter the rupiah exchange rate for this currency.");
  }
  return {
    shipment_id: shipmentId,
    po_id: poId,
    invoice_number: invoiceNumber,
    invoice_date: input.invoice_date,
    vendor_name: vendorName,
    amount: input.amount,
    currency,
    exchange_rate: currency === "IDR" ? null : rate,
    notes: input.notes?.trim() || null,
  };
}

async function withFileUrl(
  supabase: SupabaseClient,
  row: InvoiceRow,
): Promise<ShippingInvoice> {
  let fileUrl: string | null = null;
  if (row.storage_path) {
    const { data } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(row.storage_path, 3600);
    fileUrl = data?.signedUrl ?? null;
  }
  return {
    id: row.id,
    shipment_id: row.shipment_id,
    po_id: row.po_id,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    vendor_name: row.vendor_name,
    amount: Number(row.amount),
    currency: row.currency,
    exchange_rate: row.exchange_rate == null ? null : Number(row.exchange_rate),
    notes: row.notes,
    file_name: row.file_name,
    mime_type: row.mime_type,
    file_url: fileUrl,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listShippingInvoices(
  supabase: SupabaseClient,
): Promise<ShippingInvoice[]> {
  const { data, error } = await supabase
    .from("shipment_shipping_invoices")
    .select(SELECT)
    .order("invoice_date", { ascending: false });
  if (error) throw error;
  return Promise.all((data as InvoiceRow[] | null ?? []).map((row) => withFileUrl(supabase, row)));
}

async function storeFile(
  supabase: SupabaseClient,
  invoiceId: string,
  file: File,
): Promise<{ storage_path: string; file_name: string; mime_type: string | null }> {
  if (file.size > MAX_FILE_SIZE) throw new Error("File exceeds 50 MB.");
  const storagePath = `shipping-invoices/${invoiceId}/${Date.now()}-${sanitizeFileName(file.name)}`;
  const buffer = Buffer.from(await file.arrayBuffer());
  const { error } = await supabase.storage.from(STORAGE_BUCKET).upload(storagePath, buffer, {
    contentType: file.type || "application/octet-stream",
    upsert: false,
  });
  if (error) throw error;
  return {
    storage_path: storagePath,
    file_name: file.name,
    mime_type: file.type || null,
  };
}

export async function createShippingInvoice(
  supabase: SupabaseClient,
  input: ShippingInvoiceInput,
  file?: File | null,
): Promise<ShippingInvoice> {
  const row = cleanInput(input);
  const { data, error } = await supabase
    .from("shipment_shipping_invoices")
    .insert(row)
    .select(SELECT)
    .single();
  if (error) throw error;
  const created = data as InvoiceRow;
  if (!file || file.size === 0) return withFileUrl(supabase, created);

  try {
    const stored = await storeFile(supabase, created.id, file);
    const { data: updated, error: updateError } = await supabase
      .from("shipment_shipping_invoices")
      .update({ ...stored, updated_at: new Date().toISOString() })
      .eq("id", created.id)
      .select(SELECT)
      .single();
    if (updateError) throw updateError;
    return withFileUrl(supabase, updated as InvoiceRow);
  } catch (err) {
    await supabase.from("shipment_shipping_invoices").delete().eq("id", created.id);
    throw err;
  }
}

export async function updateShippingInvoice(
  supabase: SupabaseClient,
  id: string,
  input: ShippingInvoiceInput,
  file?: File | null,
  removeFile?: boolean,
): Promise<ShippingInvoice> {
  const { data: existing, error: loadError } = await supabase
    .from("shipment_shipping_invoices")
    .select(SELECT)
    .eq("id", id)
    .maybeSingle();
  if (loadError) throw loadError;
  if (!existing) throw new Error("Shipping invoice not found.");

  const patch: Record<string, unknown> = {
    ...cleanInput(input),
    updated_at: new Date().toISOString(),
  };
  const previousPath = (existing as InvoiceRow).storage_path;

  if (file && file.size > 0) {
    const stored = await storeFile(supabase, id, file);
    Object.assign(patch, stored);
  } else if (removeFile) {
    patch.storage_path = null;
    patch.file_name = null;
    patch.mime_type = null;
  }

  const { data, error } = await supabase
    .from("shipment_shipping_invoices")
    .update(patch)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error) throw error;

  if (previousPath && (file || removeFile) && previousPath !== (data as InvoiceRow).storage_path) {
    await supabase.storage.from(STORAGE_BUCKET).remove([previousPath]);
  }
  return withFileUrl(supabase, data as InvoiceRow);
}

export async function deleteShippingInvoice(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { data, error: loadError } = await supabase
    .from("shipment_shipping_invoices")
    .select("storage_path")
    .eq("id", id)
    .maybeSingle();
  if (loadError) throw loadError;
  if (!data) throw new Error("Shipping invoice not found.");

  const { error } = await supabase.from("shipment_shipping_invoices").delete().eq("id", id);
  if (error) throw error;
  const path = (data as { storage_path: string | null }).storage_path;
  if (path) await supabase.storage.from(STORAGE_BUCKET).remove([path]);
}

export interface ShipmentPoLinkRow {
  shipmentId: string;
  poId: string;
}

/** Shipments that contain at least one line from a purchase order. */
export async function listShipmentPoLinks(
  supabase: SupabaseClient,
): Promise<ShipmentPoLinkRow[]> {
  const seen = new Set<string>();
  const links: ShipmentPoLinkRow[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from("shipment_items")
      .select("id, shipment_id, purchase_order_lines!inner(po_id)")
      .order("id")
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const page = data ?? [];
    for (const row of page) {
      const poLine = Array.isArray(row.purchase_order_lines)
        ? row.purchase_order_lines[0]
        : row.purchase_order_lines;
      const shipmentId = String(row.shipment_id ?? "");
      const poId = poLine?.po_id ? String(poLine.po_id) : "";
      if (!shipmentId || !poId) continue;
      const key = `${shipmentId}:${poId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ shipmentId, poId });
    }
    if (page.length < pageSize) break;
  }
  return links;
}
