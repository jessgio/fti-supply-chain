"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { PageShell } from "@/components/dashboard/page-shell";
import { ExtractSourcingPanel } from "@/components/landed-cost/extract-sourcing-panel";
import { PackagingAllocationPanel } from "@/components/landed-cost/packaging-allocation-panel";
import type {
  BatchCost,
  CostCell,
  ProductLandedCost,
} from "@/lib/landed-cost/calculate";

function rupiah(value: number | null): string {
  if (value == null) return "—";
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);
}

function Cell({ cell }: { cell: CostCell }) {
  const pending = cell.basis === "pending";
  return (
    <div>
      {pending ? null : <div className="tabular-nums">{rupiah(cell.idrPerPiece)}</div>}
      {pending ? (
        <div className="text-[11px] leading-4 text-stone-500">{cell.label}</div>
      ) : null}
      {cell.note ? (
        <div className="mt-0.5 text-[11px] leading-4 text-stone-500">{cell.note}</div>
      ) : null}
      {!pending && cell.basis !== "paid" && cell.basis !== "none" ? (
        <div className="mt-0.5 text-[11px] leading-4 text-amber-800">{cell.label}</div>
      ) : null}
    </div>
  );
}

function BatchDetail({
  batch,
  onWeightsSaved,
}: {
  batch: BatchCost;
  onWeightsSaved?: () => void;
}) {
  return (
    <div className="space-y-4 bg-stone-50 px-4 py-4">
      <p className="text-sm text-stone-600">
        {batch.kind === "filling_run"
          ? "Manufacturing run. Packaging is added from the recipe."
          : "Bought as a finished piece. The order price is the purchase cost."}
        {batch.asOf ? ` Costs use what had arrived by ${batch.asOf}.` : ""}
        {batch.shippingDuplicate
          ? " A historical shipping invoice was also logged. The shipping payment request was used."
          : ""}
      </p>
      {batch.parts.length > 0 ? (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-stone-500">
              <th className="py-2 pr-3 font-medium">Part</th>
              <th className="py-2 pr-3 font-medium">How it was tied</th>
              <th className="py-2 pr-3 font-medium">Packaging</th>
              <th className="py-2 pr-3 font-medium">Shipping</th>
              <th className="py-2 font-medium">Surveyor</th>
            </tr>
          </thead>
          <tbody>
            {batch.parts.map((part) => (
              <tr key={part.skuId} className="border-b border-stone-100 align-top">
                <td className="py-2 pr-3">
                  <div className="font-medium">{part.skuCode}</div>
                  <div className="text-stone-500">{part.skuName}</div>
                  <div className="text-xs text-stone-400">{part.qtyPerUnit} per piece</div>
                </td>
                <td className="py-2 pr-3 text-stone-600">{part.linkDetail}</td>
                <td className="py-2 pr-3"><Cell cell={part.purchase} /></td>
                <td className="py-2 pr-3"><Cell cell={part.shipping} /></td>
                <td className="py-2"><Cell cell={part.surveyor} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {batch.extracts.length > 0 ? (
        <ul className="space-y-1 text-sm text-stone-700">
          {batch.extracts.map((extract) => (
            <li key={extract.extractSkuId}>
              {extract.name}: {extract.kgPerUnit} kg per piece
              {extract.ratePerKg != null ? `, ${rupiah(extract.ratePerKg)} per kg` : ""}.{" "}
              {extract.label} {extract.idrPerPiece != null ? rupiah(extract.idrPerPiece) : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-sm text-stone-600">{batch.filling.label}</p>
      <ExtractSourcingPanel fgPoLineId={batch.id} onSaved={onWeightsSaved} />
      <PackagingAllocationPanel fgPoLineId={batch.id} onWeightsSaved={onWeightsSaved} />
    </div>
  );
}

export function LandedCostView() {
  const [products, setProducts] = useState<ProductLandedCost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [openBatch, setOpenBatch] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/landed-cost")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load landed cost");
        if (!cancelled) setProducts(data.products ?? []);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function reloadCosts() {
    fetch("/api/landed-cost")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load landed cost");
        setProducts(data.products ?? []);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Failed to load");
      });
  }

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return products;
    return products.filter(
      (product) =>
        product.skuCode.toLowerCase().includes(needle) ||
        product.skuName.toLowerCase().includes(needle),
    );
  }, [products, query]);

  return (
    <PageShell wide>
      <div>
        <h1 className="text-2xl font-semibold text-stone-900">Landed cost</h1>
        <p className="mt-1 max-w-3xl text-sm text-stone-600">
          Cost per finished piece for each manufacturing run. A run is one
          finished-good line on a manufacturer order, with the pieces received
          against it. Import duty, import VAT, and import income tax are left
          out. Supplier withholding tax is left out of the purchase cost.
        </p>
      </div>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Search a product"
        placeholder="Search a product"
        className="w-full max-w-sm rounded-lg border border-stone-300 px-3 py-2 text-sm"
      />
      {loading ? <p className="text-sm text-stone-500">Loading costs…</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {!loading && !error && visible.length === 0 ? (
        <p className="text-sm text-stone-500">No finished-good orders to cost.</p>
      ) : null}
      <div className="space-y-3">
        {visible.map((product) => {
          const open = openId === product.skuId;
          return (
            <section key={product.skuId} className="rounded-xl border border-stone-200 bg-white">
              <button
                type="button"
                className="flex w-full items-start justify-between gap-4 px-4 py-3 text-left"
                onClick={() => {
                  setOpenId(open ? null : product.skuId);
                  setOpenBatch(null);
                }}
              >
                <span>
                  <span className="block font-medium text-stone-900">{product.skuCode}</span>
                  <span className="block text-sm text-stone-500">{product.skuName}</span>
                </span>
                <span className="text-right text-sm">
                  <span className="block font-medium tabular-nums text-stone-900">
                    {product.weightedAveragePerPiece == null
                      ? "—"
                      : rupiah(product.weightedAveragePerPiece)}
                  </span>
                  <span className="text-stone-500">
                    Weighted average
                    {product.incompleteBatches > 0
                      ? ` · ${product.incompleteBatches} run${product.incompleteBatches === 1 ? "" : "s"} incomplete`
                      : ""}
                  </span>
                </span>
              </button>
              {open ? (
                <div className="overflow-x-auto border-t border-stone-100">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-stone-200 text-stone-500">
                        <th className="px-4 py-2 font-medium">Run</th>
                        <th className="px-3 py-2 font-medium">Pieces</th>
                        <th className="px-3 py-2 font-medium">Packaging</th>
                        <th className="px-3 py-2 font-medium">Shipping</th>
                        <th className="px-3 py-2 font-medium">Surveyor</th>
                        <th className="px-3 py-2 font-medium">Extract</th>
                        <th className="px-3 py-2 font-medium">Filling</th>
                        <th className="px-3 py-2 font-medium">Landed / pc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {product.batches.map((batch) => (
                        <Fragment key={batch.id}>
                          <tr
                            className="cursor-pointer border-b border-stone-100 align-top hover:bg-stone-50"
                            onClick={() =>
                              setOpenBatch(openBatch === batch.id ? null : batch.id)
                            }
                          >
                            <td className="px-4 py-3">
                              <div className="font-medium">{batch.poNumber}</div>
                              <div className="text-stone-500">{batch.supplierName}</div>
                              <div className="text-xs text-stone-400">
                                {batch.receiptDates.length > 0
                                  ? `Received ${batch.receiptDates.join(", ")}`
                                  : "Not received"}
                              </div>
                            </td>
                            <td className="px-3 py-3 tabular-nums">{batch.piecesReceived}</td>
                            <td className="px-3 py-3"><Cell cell={batch.purchase} /></td>
                            <td className="px-3 py-3"><Cell cell={batch.shipping} /></td>
                            <td className="px-3 py-3"><Cell cell={batch.surveyor} /></td>
                            <td className="px-3 py-3"><Cell cell={batch.extract} /></td>
                            <td className="px-3 py-3"><Cell cell={batch.filling} /></td>
                            <td className="px-3 py-3 font-medium tabular-nums">
                              {rupiah(batch.landedPerPiece)}
                            </td>
                          </tr>
                          {openBatch === batch.id ? (
                            <tr className="border-b border-stone-100">
                              <td colSpan={8}>
                                <BatchDetail batch={batch} onWeightsSaved={reloadCosts} />
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
    </PageShell>
  );
}
