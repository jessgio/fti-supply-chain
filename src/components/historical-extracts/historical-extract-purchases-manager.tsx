"use client";

import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/components/dashboard/page-shell";
import { RecordCombobox } from "@/components/search/record-combobox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { HistoricalExtractPurchaseRow } from "@/lib/db/historical-extract-purchases";
import { PO_CURRENCIES } from "@/lib/procurement/currencies";

interface ExtractOption {
  id: string;
  item_no: string;
  description: string | null;
}

const EMPTY = {
  extract_id: "",
  supplier_name: "",
  purchased_on: "",
  kg: "",
  amount: "",
  currency: "IDR",
  exchange_rate: "",
  notes: "",
};

export function HistoricalExtractPurchasesManager({ canWrite }: { canWrite: boolean }) {
  const [purchases, setPurchases] = useState<HistoricalExtractPurchaseRow[]>([]);
  const [extracts, setExtracts] = useState<ExtractOption[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/historical-extract-purchases");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Failed to load historical extract purchases");
    setPurchases(data.purchases ?? []);
    setExtracts(data.extracts ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/historical-extract-purchases")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load historical extract purchases");
        if (cancelled) return;
        setPurchases(data.purchases ?? []);
        setExtracts(data.extracts ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body = new FormData();
      for (const [key, value] of Object.entries(form)) body.set(key, value);
      if (file) body.set("file", file);
      const res = await fetch("/api/historical-extract-purchases", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      setForm(EMPTY);
      setFile(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this historical extract purchase?")) return;
    const res = await fetch(`/api/historical-extract-purchases/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to delete");
      return;
    }
    await load();
  }

  return (
    <PageShell>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold text-stone-900">Historical extract purchases</h1>
          <Badge>Historical</Badge>
        </div>
        <p className="mt-1 max-w-3xl text-sm text-stone-600">
          Opening stock bought before extract purchases were recorded here. Landed
          cost uses these like a received purchase: in the average price for runs
          on or after the purchase date, and as a lot you can allocate to a batch.
        </p>
      </div>

      {canWrite ? (
        <form
          className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="block text-sm sm:col-span-2">
            <span className="mb-1 block text-stone-600">Extract</span>
            <RecordCombobox
              options={extracts.map((extract) => ({
                id: extract.id,
                label: extract.description
                  ? `${extract.item_no} · ${extract.description}`
                  : extract.item_no,
              }))}
              value={form.extract_id}
              onChange={(extractId) => setForm((current) => ({ ...current, extract_id: extractId }))}
              placeholder="Paste an extract code or name"
              emptyLabel="Choose an extract"
              allowEmpty={false}
            />
          </div>
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Supplier</span>
            <Input
              value={form.supplier_name}
              onChange={(event) => setForm({ ...form, supplier_name: event.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Date</span>
            <Input
              type="date"
              value={form.purchased_on}
              onChange={(event) => setForm({ ...form, purchased_on: event.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Kilograms bought</span>
            <Input
              type="number"
              min="0"
              step="any"
              value={form.kg}
              onChange={(event) => setForm({ ...form, kg: event.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Total paid</span>
            <Input
              type="number"
              min="0"
              step="any"
              value={form.amount}
              onChange={(event) => setForm({ ...form, amount: event.target.value })}
            />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Currency</span>
            <select
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
              value={form.currency}
              onChange={(event) => setForm({ ...form, currency: event.target.value })}
            >
              {PO_CURRENCIES.map((currency) => (
                <option key={currency.code} value={currency.code}>
                  {currency.code}
                </option>
              ))}
            </select>
          </label>
          {form.currency !== "IDR" ? (
            <label className="block text-sm">
              <span className="mb-1 block text-stone-600">Rupiah per unit</span>
              <Input
                type="number"
                min="0"
                step="any"
                value={form.exchange_rate}
                onChange={(event) => setForm({ ...form, exchange_rate: event.target.value })}
              />
            </label>
          ) : null}
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block text-stone-600">Note</span>
            <Input
              value={form.notes}
              onChange={(event) => setForm({ ...form, notes: event.target.value })}
            />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block text-stone-600">Attachment</span>
            <input type="file" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          {error ? <p className="text-sm text-rose-700 sm:col-span-2">{error}</p> : null}
          <div>
            <Button type="submit" disabled={saving}>
              Add historical purchase
            </Button>
          </div>
        </form>
      ) : error ? (
        <p className="text-sm text-rose-700">{error}</p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-stone-500">
              <th className="px-3 py-2 font-medium">Extract</th>
              <th className="px-3 py-2 font-medium">Supplier</th>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Kg</th>
              <th className="px-3 py-2 font-medium">Paid</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {purchases.map((purchase) => (
              <tr key={purchase.id} className="border-b border-stone-100">
                <td className="px-3 py-2">
                  <Badge className="mr-2">Historical</Badge>
                  <span className="font-medium">{purchase.extract_item_no}</span>
                  {purchase.extract_name ? (
                    <div className="text-stone-500">{purchase.extract_name}</div>
                  ) : null}
                  {purchase.file_url ? (
                    <a className="text-xs text-stone-500 underline" href={purchase.file_url}>
                      {purchase.file_name ?? "Attachment"}
                    </a>
                  ) : null}
                </td>
                <td className="px-3 py-2">{purchase.supplier_name}</td>
                <td className="px-3 py-2">{purchase.purchased_on}</td>
                <td className="px-3 py-2 tabular-nums">{purchase.kg}</td>
                <td className="px-3 py-2 tabular-nums">
                  {purchase.amount} {purchase.currency}
                  {purchase.exchange_rate ? ` @ ${purchase.exchange_rate}` : ""}
                </td>
                <td className="px-3 py-2 text-right">
                  {canWrite ? (
                    <button
                      type="button"
                      className="text-rose-700 underline"
                      onClick={() => void remove(purchase.id)}
                    >
                      Delete
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {purchases.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-stone-500">
                  No historical extract purchases yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </PageShell>
  );
}
