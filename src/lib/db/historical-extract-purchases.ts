import type { SupabaseClient } from "@supabase/supabase-js";

const STORAGE_BUCKET = "data-uploads";
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const SELECT =
  "id, extract_id, supplier_name, purchased_on, kg, amount, currency, exchange_rate, notes, storage_path, file_name, mime_type, created_at, updated_at, extracts(item_no, description)";

export interface HistoricalExtractPurchaseRow {
  id: string;
  extract_id: string;
  extract_item_no: string;
  extract_name: string | null;
  supplier_name: string;
  purchased_on: string;
  kg: number;
  amount: number;
  currency: string;
  exchange_rate: number | null;
  notes: string | null;
  file_name: string | null;
  file_url: string | null;
}

export interface HistoricalExtractPurchaseInput {
  extract_id: string;
  supplier_name: string;
  purchased_on: string;
  kg: number;
  amount: number;
  currency: string;
  exchange_rate?: number | null;
  notes?: string | null;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^\w.\-() ]+/g, "_").slice(0, 180);
}

export function cleanHistoricalExtractPurchase(input: HistoricalExtractPurchaseInput) {
  const extractId = input.extract_id.trim();
  const supplierName = input.supplier_name.trim();
  if (!extractId) throw new Error("Choose an extract.");
  if (!supplierName) throw new Error("Supplier is required.");
  if (!input.purchased_on) throw new Error("Purchase date is required.");
  if (!Number.isFinite(input.kg) || !(input.kg > 0)) throw new Error("Enter the kilograms bought.");
  if (!Number.isFinite(input.amount) || input.amount < 0) {
    throw new Error("Total paid must be zero or more.");
  }
  const currency = (input.currency || "IDR").trim().toUpperCase();
  if (!currency) throw new Error("Currency is required.");
  const rate = input.exchange_rate ?? null;
  if (currency !== "IDR" && (rate == null || !(rate > 0))) {
    throw new Error("Enter the rupiah exchange rate for this currency.");
  }
  return {
    extract_id: extractId,
    supplier_name: supplierName,
    purchased_on: input.purchased_on,
    kg: input.kg,
    amount: input.amount,
    currency,
    exchange_rate: currency === "IDR" ? null : rate,
    notes: input.notes?.trim() || null,
  };
}

async function withFile(
  supabase: SupabaseClient,
  row: Record<string, unknown>,
): Promise<HistoricalExtractPurchaseRow> {
  const extract = Array.isArray(row.extracts) ? row.extracts[0] : row.extracts;
  const extractRow = extract as { item_no?: string; description?: string | null } | null;
  let fileUrl: string | null = null;
  const storagePath = (row.storage_path as string | null) ?? null;
  if (storagePath) {
    const { data } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(storagePath, 3600);
    fileUrl = data?.signedUrl ?? null;
  }
  return {
    id: String(row.id),
    extract_id: String(row.extract_id),
    extract_item_no: extractRow?.item_no ?? "",
    extract_name: extractRow?.description ?? null,
    supplier_name: String(row.supplier_name ?? ""),
    purchased_on: String(row.purchased_on ?? "").slice(0, 10),
    kg: Number(row.kg),
    amount: Number(row.amount),
    currency: String(row.currency ?? "IDR"),
    exchange_rate: row.exchange_rate == null ? null : Number(row.exchange_rate),
    notes: (row.notes as string | null) ?? null,
    file_name: (row.file_name as string | null) ?? null,
    file_url: fileUrl,
  };
}

export async function listHistoricalExtractPurchases(
  supabase: SupabaseClient,
): Promise<HistoricalExtractPurchaseRow[]> {
  const { data, error } = await supabase
    .from("historical_extract_purchases")
    .select(SELECT)
    .order("purchased_on", { ascending: false });
  if (error) throw error;
  return Promise.all((data ?? []).map((row) => withFile(supabase, row as Record<string, unknown>)));
}

async function storeFile(supabase: SupabaseClient, id: string, file: File) {
  if (file.size > MAX_FILE_SIZE) throw new Error("File exceeds 50 MB.");
  const storagePath = `historical-extracts/${id}/${Date.now()}-${sanitizeFileName(file.name)}`;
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

export async function createHistoricalExtractPurchase(
  supabase: SupabaseClient,
  input: HistoricalExtractPurchaseInput,
  file?: File | null,
): Promise<HistoricalExtractPurchaseRow> {
  const cleaned = cleanHistoricalExtractPurchase(input);
  const { data, error } = await supabase
    .from("historical_extract_purchases")
    .insert(cleaned)
    .select(SELECT)
    .single();
  if (error) throw error;
  if (file && file.size > 0) {
    const stored = await storeFile(supabase, data.id, file);
    const { error: fileError } = await supabase
      .from("historical_extract_purchases")
      .update(stored)
      .eq("id", data.id);
    if (fileError) throw fileError;
    return withFile(supabase, { ...data, ...stored });
  }
  return withFile(supabase, data as Record<string, unknown>);
}

export async function deleteHistoricalExtractPurchase(
  supabase: SupabaseClient,
  id: string,
): Promise<void> {
  const { data, error: loadError } = await supabase
    .from("historical_extract_purchases")
    .select("storage_path")
    .eq("id", id)
    .maybeSingle();
  if (loadError) throw loadError;
  if (!data) throw new Error("Historical extract purchase not found.");
  const { error } = await supabase.from("historical_extract_purchases").delete().eq("id", id);
  if (error) throw error;
  if (data.storage_path) await supabase.storage.from(STORAGE_BUCKET).remove([data.storage_path]);
}
