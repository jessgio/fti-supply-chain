"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { PackagingAllocationPanel } from "@/components/landed-cost/packaging-allocation-panel";
import { EditPoDialog, type PoSkuOption } from "@/components/procurement/edit-po-dialog";
import { PoPaymentsSection } from "@/components/procurement/po-payments-section";
import { ShipmentEditDialog } from "@/components/shipments/shipment-edit-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ShippingInvoice } from "@/lib/db/shipping-invoices";
import { STATUS_LABELS, STATUS_STYLES } from "@/lib/procurement/po-status";
import {
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_STATUS_STYLES,
  SHIPMENT_TYPE_LABELS,
} from "@/lib/shipments/constants";
import { formatDate } from "@/lib/utils";
import type {
  PurchaseOrder,
  Shipment,
  ShipmentItemRef,
  ShipmentLarkSubmission,
  Supplier,
} from "@/types/database";

export type DrawerRecord = { kind: "shipment" | "purchase_order"; id: string };

export function RecordDrawer({
  target,
  invoices,
  canWrite,
  onClose,
  onOpen,
  onSaved,
}: {
  target: DrawerRecord | null;
  invoices: ShippingInvoice[];
  canWrite: boolean;
  onClose: () => void;
  onOpen: (target: DrawerRecord) => void;
  onSaved: () => void;
}) {
  const [reloadToken, setReloadToken] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [submissions, setSubmissions] = useState<ShipmentLarkSubmission[]>([]);
  const [purchaseOrder, setPurchaseOrder] = useState<PurchaseOrder | null>(null);
  const [shipmentEditOpen, setShipmentEditOpen] = useState(false);
  const [poEditOpen, setPoEditOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [skuOptions, setSkuOptions] = useState<PoSkuOption[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [weightSignature, setWeightSignature] = useState("");
  const [savingWeights, setSavingWeights] = useState(false);

  const requestKey = target ? `${target.kind}:${target.id}` : "";

  useEffect(() => {
    if (!target) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelectorAll("[role='dialog']").length > 1) return;
      event.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [target, onClose]);

  useEffect(() => {
    if (!target) return;
    const key = `${target.kind}:${target.id}`;
    let cancelled = false;
    void (async () => {
      setLoadError(null);
      try {
        if (target.kind === "shipment") {
          const res = await fetch(`/api/shipments/${target.id}/ap`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? "Could not load this shipment");
          if (cancelled) return;
          setShipment(data.shipment ?? null);
          setSubmissions(data.submissions ?? []);
          setPurchaseOrder(null);
        } else {
          const res = await fetch(`/api/procurement/pos/${target.id}`);
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? "Could not load this purchase order");
          if (cancelled) return;
          setPurchaseOrder(data.purchaseOrder ?? null);
          setShipment(null);
          setSubmissions([]);
        }
        if (!cancelled) setLoadedKey(key);
      } catch (err) {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : "Could not load");
        setShipment(null);
        setPurchaseOrder(null);
        setSubmissions([]);
        setLoadedKey(key);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target, reloadToken]);

  const lines = shipment ? shipmentLines(shipment) : [];
  const signature = lines
    .map((item) => `${item.id}:${item.gross_weight_kg ?? ""}`)
    .join("|");
  if (shipment && signature !== weightSignature) {
    const next: Record<string, string> = {};
    for (const item of lines) {
      next[item.id] = item.gross_weight_kg != null ? String(item.gross_weight_kg) : "";
    }
    setWeightSignature(signature);
    setWeights(next);
  }

  const refresh = useCallback(() => {
    setReloadToken((current) => current + 1);
    onSaved();
  }, [onSaved]);

  async function openPoEditor() {
    if (!purchaseOrder) return;
    setActionError(null);
    if (suppliers.length === 0 || skuOptions.length === 0) {
      setLoadingCatalog(true);
      try {
        const [supplierRes, skuRes] = await Promise.all([
          fetch("/api/procurement/suppliers"),
          fetch("/api/procurement/skus"),
        ]);
        const supplierData = await supplierRes.json();
        const skuData = await skuRes.json();
        if (!supplierRes.ok) throw new Error(supplierData.error ?? "Could not load suppliers");
        if (!skuRes.ok) throw new Error(skuData.error ?? "Could not load products");
        setSuppliers(supplierData.suppliers ?? []);
        setSkuOptions(skuData.skus ?? []);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "Could not open the editor");
        setLoadingCatalog(false);
        return;
      }
      setLoadingCatalog(false);
    }
    setPoEditOpen(true);
  }

  async function saveWeights() {
    if (!shipment) return;
    setSavingWeights(true);
    setActionError(null);
    try {
      const res = await fetch(`/api/shipments/${shipment.id}/weights`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weights: lines.map((item) => ({
            shipment_item_id: item.id,
            gross_weight_kg: (weights[item.id] ?? "").trim() ? Number(weights[item.id]) : null,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not save weights");
      setShipment(data.shipment);
      onSaved();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save weights");
    } finally {
      setSavingWeights(false);
    }
  }

  if (!target) return null;

  const ready = loadedKey === requestKey;
  const linkedInvoices = invoices.filter((invoice) =>
    target.kind === "shipment" ? invoice.shipment_id === target.id : invoice.po_id === target.id,
  );
  const title =
    target.kind === "shipment"
      ? (shipment?.shipment_number ?? "Shipment")
      : (purchaseOrder?.po_number ?? "Purchase order");

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label="Close details"
        className="absolute inset-0 bg-stone-900/40"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-drawer-title"
        className="absolute inset-y-0 right-0 flex w-full flex-col bg-white shadow-xl sm:w-[min(42rem,100%)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
              {target.kind === "shipment" ? "Shipment" : "Purchase order"}
            </p>
            <h2 id="record-drawer-title" className="truncate text-lg font-semibold text-stone-900">
              {ready ? title : "Loading"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {!ready ? <p className="text-sm text-stone-500">Loading details…</p> : null}
          {ready && loadError ? <p className="text-sm text-rose-700">{loadError}</p> : null}
          {ready && !loadError && target.kind === "shipment" && shipment ? (
            <ShipmentBody
              shipment={shipment}
              lines={lines}
              submissions={submissions}
              invoices={linkedInvoices}
              canWrite={canWrite}
              weights={weights}
              savingWeights={savingWeights}
              onWeightChange={(itemId, value) =>
                setWeights((current) => ({ ...current, [itemId]: value }))
              }
              onSaveWeights={() => void saveWeights()}
              onEditShipment={() => setShipmentEditOpen(true)}
              onOpenPo={(id) => onOpen({ kind: "purchase_order", id })}
              onAllocationsSaved={onSaved}
            />
          ) : null}
          {ready && !loadError && target.kind === "purchase_order" && purchaseOrder ? (
            <PurchaseOrderBody
              purchaseOrder={purchaseOrder}
              invoices={linkedInvoices}
              canWrite={canWrite}
              loadingCatalog={loadingCatalog}
              paymentBusy={paymentBusy}
              setPaymentBusy={setPaymentBusy}
              setActionError={setActionError}
              onEdit={() => void openPoEditor()}
              onPurchaseOrder={(next) => {
                setPurchaseOrder(next);
                onSaved();
              }}
            />
          ) : null}
          {actionError ? <p className="mt-3 text-sm text-rose-700">{actionError}</p> : null}
        </div>
      </div>
      {shipment && shipment.status !== "closed" ? (
        <ShipmentEditDialog
          shipmentId={shipmentEditOpen ? shipment.id : null}
          open={shipmentEditOpen}
          onClose={() => setShipmentEditOpen(false)}
          onSaved={refresh}
        />
      ) : null}
      {poEditOpen && purchaseOrder ? (
        <EditPoDialog
          key={purchaseOrder.id}
          po={purchaseOrder}
          suppliers={suppliers}
          skus={skuOptions}
          onClose={() => setPoEditOpen(false)}
          onSaved={(updated) => {
            setPurchaseOrder(updated);
            setPoEditOpen(false);
            onSaved();
          }}
          onSupplierCreated={(supplier) => setSuppliers((current) => [...current, supplier])}
        />
      ) : null}
    </div>
  );
}

function ShipmentBody({
  shipment,
  lines,
  submissions,
  invoices,
  canWrite,
  weights,
  savingWeights,
  onWeightChange,
  onSaveWeights,
  onEditShipment,
  onOpenPo,
  onAllocationsSaved,
}: {
  shipment: Shipment;
  lines: ShipmentItemRef[];
  submissions: ShipmentLarkSubmission[];
  invoices: ShippingInvoice[];
  canWrite: boolean;
  weights: Record<string, string>;
  savingWeights: boolean;
  onWeightChange: (itemId: string, value: string) => void;
  onSaveWeights: () => void;
  onEditShipment: () => void;
  onOpenPo: (id: string) => void;
  onAllocationsSaved: () => void;
}) {
  const closed = shipment.status === "closed";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={SHIPMENT_STATUS_STYLES[shipment.status]}>
          {SHIPMENT_STATUS_LABELS[shipment.status]}
        </Badge>
        <Badge>{SHIPMENT_TYPE_LABELS[shipment.shipment_type]}</Badge>
        {canWrite && !closed ? (
          <Button type="button" variant="outline" size="sm" onClick={onEditShipment}>
            Edit shipment
          </Button>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Detail label="Departure" value={formatDate(shipment.estimated_departure_date)} />
        <Detail label="Expected delivery" value={formatDate(shipment.expected_delivery_date)} />
      </dl>
      {closed ? (
        <p className="text-sm text-stone-600">
          This shipment is closed. Gross weight and packaging allocations can still be
          updated. Quantities and receipts stay as they are.
        </p>
      ) : null}
      <section className="space-y-2">
        <h3 className="text-sm font-medium text-stone-900">Lines</h3>
        {lines.length === 0 ? (
          <p className="text-sm text-stone-500">No lines on this shipment.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500">
                  <th className="py-2 pr-3 font-medium">SKU</th>
                  <th className="py-2 pr-3 font-medium">Qty</th>
                  <th className="py-2 pr-3 font-medium">Gross kg</th>
                  <th className="py-2 font-medium">PO</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((item) => (
                  <tr key={item.id} className="border-b border-stone-100">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{item.sku_code}</div>
                      <div className="text-stone-500">{item.sku_name ?? "—"}</div>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{formatQty(item.quantity)}</td>
                    <td className="py-2 pr-3">
                      {canWrite ? (
                        <Input
                          className="h-8 w-24"
                          type="number"
                          min="0"
                          step="any"
                          placeholder="kg"
                          value={weights[item.id] ?? ""}
                          onChange={(event) => onWeightChange(item.id, event.target.value)}
                        />
                      ) : (
                        <span className="tabular-nums">
                          {item.gross_weight_kg != null ? formatQty(item.gross_weight_kg) : "—"}
                        </span>
                      )}
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        className="text-left text-emerald-800 underline"
                        onClick={() => onOpenPo(item.po_id)}
                      >
                        {item.po_number}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canWrite && lines.length > 0 ? (
          <Button type="button" disabled={savingWeights} onClick={onSaveWeights}>
            Save weights
          </Button>
        ) : null}
      </section>
      {canWrite ? (
        <PackagingAllocationPanel shipmentId={shipment.id} onChanged={onAllocationsSaved} />
      ) : null}
      <InvoiceList invoices={invoices} />
      <section className="space-y-2">
        <h3 className="text-sm font-medium text-stone-900">Payment requests</h3>
        {submissions.length === 0 ? (
          <p className="text-sm text-stone-500">No payment requests linked.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {submissions.map((submission) => (
              <li key={submission.id} className="rounded-lg border border-stone-200 px-3 py-2">
                <div className="font-medium capitalize">{submission.invoice_kind}</div>
                <div className="text-stone-600">
                  {submission.submitted_amount != null
                    ? formatMoney(
                        submission.submitted_amount,
                        submission.submitted_currency ?? "IDR",
                        submission.exchange_rate,
                      )
                    : "No amount"}
                  {submission.lark_approval_status
                    ? ` · ${submission.lark_approval_status}`
                    : ""}
                </div>
                {submission.lark_serial_number ? (
                  <div className="text-stone-500">{submission.lark_serial_number}</div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function PurchaseOrderBody({
  purchaseOrder,
  invoices,
  canWrite,
  loadingCatalog,
  paymentBusy,
  setPaymentBusy,
  setActionError,
  onEdit,
  onPurchaseOrder,
}: {
  purchaseOrder: PurchaseOrder;
  invoices: ShippingInvoice[];
  canWrite: boolean;
  loadingCatalog: boolean;
  paymentBusy: boolean;
  setPaymentBusy: (busy: boolean) => void;
  setActionError: (error: string | null) => void;
  onEdit: () => void;
  onPurchaseOrder: (po: PurchaseOrder) => void;
}) {
  const payments = [...(purchaseOrder.payments ?? [])].sort((a, b) =>
    b.payment_date.localeCompare(a.payment_date),
  );
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={STATUS_STYLES[purchaseOrder.status]}>
          {STATUS_LABELS[purchaseOrder.status]}
        </Badge>
        {canWrite && purchaseOrder.status !== "cancelled" ? (
          <Button type="button" variant="outline" size="sm" disabled={loadingCatalog} onClick={onEdit}>
            {loadingCatalog ? "Loading editor" : "Edit purchase order"}
          </Button>
        ) : null}
      </div>
      <dl className="grid gap-3 text-sm">
        <Detail label="Supplier" value={purchaseOrder.supplier_name ?? "—"} />
        <Detail
          label="Surveyor"
          value={
            purchaseOrder.surveyor_amount != null
              ? formatMoney(
                  purchaseOrder.surveyor_amount,
                  purchaseOrder.surveyor_currency || purchaseOrder.currency || "IDR",
                  purchaseOrder.surveyor_exchange_rate,
                )
              : "None"
          }
        />
      </dl>
      <section className="space-y-2">
        <h3 className="text-sm font-medium text-stone-900">Lines</h3>
        {(purchaseOrder.lines ?? []).length === 0 ? (
          <p className="text-sm text-stone-500">No lines.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500">
                  <th className="py-2 pr-3 font-medium">SKU</th>
                  <th className="py-2 pr-3 font-medium">Ordered</th>
                  <th className="py-2 pr-3 font-medium">Received</th>
                  <th className="py-2 font-medium">Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {(purchaseOrder.lines ?? []).map((line) => (
                  <tr key={line.id} className="border-b border-stone-100">
                    <td className="py-2 pr-3">
                      <div className="font-medium">{line.sku_code ?? "—"}</div>
                      <div className="text-stone-500">{line.sku_name ?? "—"}</div>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{formatQty(line.qty_ordered)}</td>
                    <td className="py-2 pr-3 tabular-nums">{formatQty(line.qty_received)}</td>
                    <td className="py-2 tabular-nums">
                      {line.unit_cost != null
                        ? formatMoney(line.unit_cost, purchaseOrder.currency || "IDR")
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-medium text-stone-900">Payments</h3>
        {canWrite ? (
          <PoPaymentsSection
            po={purchaseOrder}
            busy={paymentBusy}
            setBusy={setPaymentBusy}
            setError={setActionError}
            onUpdated={onPurchaseOrder}
          />
        ) : payments.length === 0 ? (
          <p className="text-sm text-stone-500">No payments logged.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {payments.map((payment) => (
              <li key={payment.id} className="rounded-lg border border-stone-200 px-3 py-2">
                <div className="font-medium">
                  {formatMoney(payment.amount, payment.currency, payment.exchange_rate)}
                </div>
                <div className="text-stone-600">
                  {formatDate(payment.payment_date)} · {payment.purpose}
                </div>
                <div className="text-stone-500">
                  {payment.payment_request_number}
                  {payment.tax_withholding
                    ? ` · withholding ${formatMoney(payment.tax_withholding, payment.currency, payment.exchange_rate)}`
                    : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <InvoiceList invoices={invoices} />
    </div>
  );
}

function InvoiceList({ invoices }: { invoices: ShippingInvoice[] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium text-stone-900">Historical shipping invoices</h3>
      {invoices.length === 0 ? (
        <p className="text-sm text-stone-500">No historical invoices linked.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {invoices.map((invoice) => (
            <li key={invoice.id} className="rounded-lg border border-stone-200 px-3 py-2">
              <div className="font-medium">{invoice.invoice_number}</div>
              <div className="text-stone-600">
                {formatDate(invoice.invoice_date)} · {invoice.vendor_name}
              </div>
              <div className="tabular-nums text-stone-700">
                {formatMoney(invoice.amount, invoice.currency, invoice.exchange_rate)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-stone-500">{label}</dt>
      <dd className="font-medium text-stone-900">{value}</dd>
    </div>
  );
}

function shipmentLines(shipment: Shipment): ShipmentItemRef[] {
  return (shipment.purchase_orders ?? []).flatMap((po) => po.items ?? []);
}

function formatQty(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(value);
}

function formatMoney(amount: number, currency: string, rate?: number | null): string {
  const value = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(amount);
  const rateText =
    currency !== "IDR" && rate != null
      ? ` @ ${new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(rate)}`
      : "";
  return `${value} ${currency}${rateText}`;
}
