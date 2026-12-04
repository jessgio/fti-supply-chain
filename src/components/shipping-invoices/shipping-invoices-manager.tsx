"use client";

import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/components/dashboard/page-shell";
import { RecordCombobox } from "@/components/search/record-combobox";
import {
  RecordDrawer,
  type DrawerRecord,
} from "@/components/shipping-invoices/record-drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PO_CURRENCIES } from "@/lib/procurement/currencies";
import type { ShippingInvoice } from "@/lib/db/shipping-invoices";
import { fillEmptyLink, linkedIds, type ShipmentPoLink } from "@/lib/shipping-invoices/suggest-links";

interface Option {
  id: string;
  shipment_number?: string;
  po_number?: string;
}

const EMPTY = {
  shipment_id: "",
  po_id: "",
  invoice_number: "",
  invoice_date: "",
  vendor_name: "",
  amount: "",
  currency: "IDR",
  exchange_rate: "",
  notes: "",
};

export function ShippingInvoicesManager({ canWrite }: { canWrite: boolean }) {
  const [invoices, setInvoices] = useState<ShippingInvoice[]>([]);
  const [drawer, setDrawer] = useState<DrawerRecord | null>(null);
  const [shipments, setShipments] = useState<Option[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<Option[]>([]);
  const [links, setLinks] = useState<ShipmentPoLink[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removeFile, setRemoveFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/shipping-invoices");
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Failed to load shipping invoices");
    setInvoices(data.invoices ?? []);
    setShipments(data.shipments ?? []);
    setPurchaseOrders(data.purchaseOrders ?? []);
    setLinks(data.links ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/shipping-invoices")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load shipping invoices");
        if (cancelled) return;
        setInvoices(data.invoices ?? []);
        setShipments(data.shipments ?? []);
        setPurchaseOrders(data.purchaseOrders ?? []);
        setLinks(data.links ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function edit(invoice: ShippingInvoice) {
    setEditingId(invoice.id);
    setRemoveFile(false);
    setFile(null);
    setForm({
      shipment_id: invoice.shipment_id ?? "",
      po_id: invoice.po_id ?? "",
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      vendor_name: invoice.vendor_name,
      amount: String(invoice.amount),
      currency: invoice.currency,
      exchange_rate: invoice.exchange_rate == null ? "" : String(invoice.exchange_rate),
      notes: invoice.notes ?? "",
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body = new FormData();
      for (const [key, value] of Object.entries(form)) body.set(key, value);
      if (file) body.set("file", file);
      if (removeFile) body.set("remove_file", "true");
      const res = await fetch(
        editingId ? `/api/shipping-invoices/${editingId}` : "/api/shipping-invoices",
        { method: editingId ? "PATCH" : "POST", body },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      setForm(EMPTY);
      setFile(null);
      setEditingId(null);
      setRemoveFile(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  function chooseShipment(shipmentId: string) {
    setForm((current) => ({
      ...current,
      shipment_id: shipmentId,
      po_id: fillEmptyLink({
        currentId: current.po_id,
        matches: linkedIds(links, "shipmentId", shipmentId, "poId"),
      }),
    }));
  }

  function choosePo(poId: string) {
    setForm((current) => ({
      ...current,
      po_id: poId,
      shipment_id: fillEmptyLink({
        currentId: current.shipment_id,
        matches: linkedIds(links, "poId", poId, "shipmentId"),
      }),
    }));
  }

  const shipmentsForPo = linkedIds(links, "poId", form.po_id, "shipmentId");
  const posForShipment = linkedIds(links, "shipmentId", form.shipment_id, "poId");

  async function remove(id: string) {
    if (!confirm("Delete this shipping invoice?")) return;
    const res = await fetch(`/api/shipping-invoices/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to delete");
      return;
    }
    if (editingId === id) {
      setEditingId(null);
      setForm(EMPTY);
    }
    await load();
  }

  return (
    <PageShell>
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Historical shipping invoices</h1>
        <p className="mt-1 max-w-3xl text-sm text-stone-600">
          Use this for shipping bills from before the shipping payment request
          was in use. Landed cost uses the payment request when one exists, and
          shows that both were logged. It uses this invoice only when the
          shipment has no shipping payment request.
        </p>
      </div>

      <form
        className="grid gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="block text-sm">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-stone-600">Shipment</span>
            {form.shipment_id ? (
              <button
                type="button"
                className="text-emerald-800 underline"
                onClick={() => setDrawer({ kind: "shipment", id: form.shipment_id })}
              >
                {shipments.find((shipment) => shipment.id === form.shipment_id)?.shipment_number ??
                  "Open shipment"}
              </button>
            ) : null}
          </div>
          <RecordCombobox
            options={shipments.map((shipment) => ({
              id: shipment.id,
              label: shipment.shipment_number ?? shipment.id,
            }))}
            value={form.shipment_id}
            onChange={chooseShipment}
            placeholder="Paste a shipment number"
            emptyLabel="No shipment"
            preferredIds={form.po_id && !form.shipment_id ? shipmentsForPo : undefined}
          />
          {form.po_id && !form.shipment_id && shipmentsForPo.length === 0 ? (
            <p className="mt-1 text-sm text-stone-500">No shipment found for this PO</p>
          ) : null}
        </div>
        <div className="block text-sm">
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-stone-600">Purchase order</span>
            {form.po_id ? (
              <button
                type="button"
                className="text-emerald-800 underline"
                onClick={() => setDrawer({ kind: "purchase_order", id: form.po_id })}
              >
                {purchaseOrders.find((po) => po.id === form.po_id)?.po_number ?? "Open purchase order"}
              </button>
            ) : null}
          </div>
          <RecordCombobox
            options={purchaseOrders.map((po) => ({
              id: po.id,
              label: po.po_number ?? po.id,
            }))}
            value={form.po_id}
            onChange={choosePo}
            placeholder="Paste a PO number"
            emptyLabel="No purchase order"
            preferredIds={form.shipment_id && !form.po_id ? posForShipment : undefined}
          />
          {form.shipment_id && !form.po_id && posForShipment.length === 0 ? (
            <p className="mt-1 text-sm text-stone-500">No purchase order found for this shipment</p>
          ) : null}
        </div>
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Invoice number</span>
          <Input
            value={form.invoice_number}
            onChange={(event) => setForm({ ...form, invoice_number: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Invoice date</span>
          <Input
            type="date"
            value={form.invoice_date}
            onChange={(event) => setForm({ ...form, invoice_date: event.target.value })}
          />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block text-stone-600">Forwarder or vendor</span>
          <Input
            value={form.vendor_name}
            onChange={(event) => setForm({ ...form, vendor_name: event.target.value })}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Amount</span>
          <Input
            type="number"
            min="0"
            step="any"
            value={form.amount}
            onChange={(event) => setForm({ ...form, amount: event.target.value })}
          />
          <span className="mt-1 block text-xs text-stone-500">Use 0 when there is no charge.</span>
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
          <input
            type="file"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          {editingId && !removeFile ? (
            <button
              type="button"
              className="mt-1 block text-xs text-stone-500 underline"
              onClick={() => setRemoveFile(true)}
            >
              Remove the current file on save
            </button>
          ) : null}
        </label>
        {error ? <p className="text-sm text-rose-700 sm:col-span-2">{error}</p> : null}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={saving}>
            {editingId ? "Save changes" : "Add invoice"}
          </Button>
          {editingId ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setEditingId(null);
                setForm(EMPTY);
                setFile(null);
                setRemoveFile(false);
              }}
            >
              Cancel
            </Button>
          ) : null}
        </div>
      </form>

      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-stone-500">
              <th className="px-3 py-2 font-medium">Invoice</th>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Vendor</th>
              <th className="px-3 py-2 font-medium">Shipment</th>
              <th className="px-3 py-2 font-medium">PO</th>
              <th className="px-3 py-2 font-medium">Amount</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((invoice) => (
              <tr key={invoice.id} className="border-b border-stone-100">
                <td className="px-3 py-2">
                  <div>{invoice.invoice_number}</div>
                  {invoice.file_url ? (
                    <a className="text-xs text-stone-500 underline" href={invoice.file_url}>
                      {invoice.file_name ?? "Attachment"}
                    </a>
                  ) : null}
                </td>
                <td className="px-3 py-2">{invoice.invoice_date}</td>
                <td className="px-3 py-2">{invoice.vendor_name}</td>
                <td className="px-3 py-2">
                  <RecordButton
                    label={
                      shipments.find((shipment) => shipment.id === invoice.shipment_id)
                        ?.shipment_number
                    }
                    onClick={
                      invoice.shipment_id
                        ? () => setDrawer({ kind: "shipment", id: invoice.shipment_id! })
                        : null
                    }
                  />
                </td>
                <td className="px-3 py-2">
                  <RecordButton
                    label={purchaseOrders.find((po) => po.id === invoice.po_id)?.po_number}
                    onClick={
                      invoice.po_id
                        ? () => setDrawer({ kind: "purchase_order", id: invoice.po_id! })
                        : null
                    }
                  />
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {invoice.amount} {invoice.currency}
                  {invoice.exchange_rate ? ` @ ${invoice.exchange_rate}` : ""}
                </td>
                <td className="px-3 py-2 text-right">
                  <button type="button" className="mr-3 text-stone-600 underline" onClick={() => edit(invoice)}>
                    Edit
                  </button>
                  <button type="button" className="text-rose-700 underline" onClick={() => void remove(invoice.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {invoices.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-stone-500">
                  No historical shipping invoices yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <RecordDrawer
        target={drawer}
        invoices={invoices}
        canWrite={canWrite}
        onClose={() => setDrawer(null)}
        onOpen={setDrawer}
        onSaved={() => void load()}
      />
    </PageShell>
  );
}

function RecordButton({
  label,
  onClick,
}: {
  label: string | null | undefined;
  onClick: (() => void) | null;
}) {
  if (!label || !onClick) return "—";
  return (
    <button type="button" className="text-left text-emerald-800 underline" onClick={onClick}>
      {label}
    </button>
  );
}
