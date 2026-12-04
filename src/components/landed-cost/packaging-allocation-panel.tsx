"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  AllocationBatch,
  AllocationSource,
  AllocationView,
} from "@/lib/db/packaging-allocations";

function pieces(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

export function PackagingAllocationPanel({
  shipmentId,
  fgPoLineId,
  onWeightsSaved,
}: {
  shipmentId?: string;
  fgPoLineId?: string;
  onWeightsSaved?: () => void;
}) {
  const [allocations, setAllocations] = useState<AllocationView[]>([]);
  const [sources, setSources] = useState<AllocationSource[]>([]);
  const [batches, setBatches] = useState<AllocationBatch[]>([]);
  const [sourceKey, setSourceKey] = useState("");
  const [batchId, setBatchId] = useState(fgPoLineId ?? "");
  const [qty, setQty] = useState("");
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [savingWeights, setSavingWeights] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (shipmentId) params.set("shipmentId", shipmentId);
    if (fgPoLineId) params.set("fgPoLineId", fgPoLineId);
    const res = await fetch(`/api/packaging-allocations?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Failed to load allocations");
    setAllocations(data.allocations ?? []);
    setSources(data.sources ?? []);
    setBatches(data.batches ?? []);
    const nextWeights: Record<string, string> = {};
    for (const source of (data.sources ?? []) as AllocationSource[]) {
      if (!source.shipment_item_id) continue;
      nextWeights[source.shipment_item_id] =
        source.gross_weight_kg != null ? String(source.gross_weight_kg) : "";
    }
    setWeights(nextWeights);
  }, [shipmentId, fgPoLineId]);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (shipmentId) params.set("shipmentId", shipmentId);
    if (fgPoLineId) params.set("fgPoLineId", fgPoLineId);
    fetch(`/api/packaging-allocations?${params}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load allocations");
        if (cancelled) return;
        setAllocations(data.allocations ?? []);
        setSources(data.sources ?? []);
        setBatches(data.batches ?? []);
        const nextWeights: Record<string, string> = {};
        for (const source of (data.sources ?? []) as AllocationSource[]) {
          if (!source.shipment_item_id) continue;
          nextWeights[source.shipment_item_id] =
            source.gross_weight_kg != null ? String(source.gross_weight_kg) : "";
        }
        setWeights(nextWeights);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      });
    return () => {
      cancelled = true;
    };
  }, [shipmentId, fgPoLineId]);

  async function saveWeights() {
    setError(null);
    setSavingWeights(true);
    try {
      const byShipment = new Map<string, Array<{ shipment_item_id: string; gross_weight_kg: number | null }>>();
      for (const source of sources) {
        if (!source.shipment_id || !source.shipment_item_id) continue;
        const raw = (weights[source.shipment_item_id] ?? "").trim();
        const list = byShipment.get(source.shipment_id) ?? [];
        list.push({
          shipment_item_id: source.shipment_item_id,
          gross_weight_kg: raw ? Number(raw) : null,
        });
        byShipment.set(source.shipment_id, list);
      }
      if (byShipment.size === 0) {
        setError("No shipment lines to weigh.");
        return;
      }
      for (const [id, rows] of byShipment) {
        const res = await fetch(`/api/shipments/${id}/weights`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ weights: rows }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not save weights");
      }
      await load();
      onWeightsSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save weights");
    } finally {
      setSavingWeights(false);
    }
  }

  async function addAllocation() {
    setError(null);
    const source = sources.find((row) => sourceKey === sourceIdentity(row));
    if (!source) {
      setError("Choose the packaging line to allocate.");
      return;
    }
    const res = await fetch("/api/packaging-allocations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shipment_item_id: source.shipment_item_id,
        packaging_po_line_id: source.packaging_po_line_id,
        fg_po_line_id: batchId,
        qty: Number(qty),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not save");
      return;
    }
    setQty("");
    await load().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Failed to reload");
    });
  }

  async function saveQty(id: string) {
    setError(null);
    const res = await fetch(`/api/packaging-allocations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ qty: Number(editing[id]) }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not save");
      return;
    }
    await load();
  }

  async function remove(id: string) {
    if (!confirm("Remove this allocation? The pieces go back to buffer.")) return;
    const res = await fetch(`/api/packaging-allocations/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not delete");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium text-stone-900">Packaging allocations</h3>
        <p className="text-sm text-stone-600">
          Point pieces from a packaging shipment at a manufacturing run. What is
          not allocated stays as buffer. The cost per piece of a line does not
          change when you split it.
        </p>
      </div>
      {fgPoLineId && sources.some((source) => source.shipment_item_id) ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-stone-800">Gross weight</p>
          <p className="text-sm text-stone-600">
            Weight can be entered after a shipment is closed. This does not change quantities.
          </p>
          {sources
            .filter((source) => source.shipment_item_id)
            .map((source) => (
              <label key={sourceIdentity(source)} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 text-stone-700">{source.label}</span>
                <Input
                  className="h-8 w-28"
                  type="number"
                  min="0"
                  step="any"
                  placeholder="kg"
                  value={weights[source.shipment_item_id ?? ""] ?? ""}
                  onChange={(event) =>
                    setWeights((prev) => ({
                      ...prev,
                      [source.shipment_item_id ?? ""]: event.target.value,
                    }))
                  }
                />
              </label>
            ))}
          <Button type="button" disabled={savingWeights} onClick={() => void saveWeights()}>
            Save weights
          </Button>
        </div>
      ) : null}
      {sources.length > 0 ? (
        <ul className="space-y-1 text-sm text-stone-700">
          {sources.map((source) => (
            <li key={sourceIdentity(source)}>
              {source.label}: {pieces(source.allocated_qty)} allocated,{" "}
              {pieces(source.buffer_qty)} buffer of {pieces(source.source_qty)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stone-500">No packaging lines to allocate here.</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-stone-200 text-stone-500">
              <th className="py-2 pr-3 font-medium">Packaging</th>
              <th className="py-2 pr-3 font-medium">Run</th>
              <th className="py-2 pr-3 font-medium">Pieces</th>
              <th className="py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {allocations.map((row) => (
              <tr key={row.id} className="border-b border-stone-100">
                <td className="py-2 pr-3">
                  <div className="font-medium">{row.packaging_sku_code}</div>
                  <div className="text-stone-500">
                    {row.shipment_number ?? row.packaging_po_number}
                  </div>
                </td>
                <td className="py-2 pr-3">
                  {row.fg_po_number} · {row.fg_sku_code}
                </td>
                <td className="py-2 pr-3">
                  <Input
                    className="h-8 w-24"
                    type="number"
                    min="0"
                    step="any"
                    value={editing[row.id] ?? String(row.qty)}
                    onChange={(event) =>
                      setEditing((prev) => ({ ...prev, [row.id]: event.target.value }))
                    }
                  />
                </td>
                <td className="py-2 text-right">
                  <button type="button" className="mr-3 text-stone-600 underline" onClick={() => void saveQty(row.id)}>
                    Save
                  </button>
                  <button type="button" className="text-rose-700 underline" onClick={() => void remove(row.id)}>
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block text-stone-600">Packaging line</span>
          <select
            className="w-full rounded-lg border border-stone-300 px-3 py-2"
            value={sourceKey}
            onChange={(event) => setSourceKey(event.target.value)}
          >
            <option value="">Choose</option>
            {sources.map((source) => (
              <option key={sourceIdentity(source)} value={sourceIdentity(source)}>
                {source.label} · buffer {pieces(source.buffer_qty)}
              </option>
            ))}
          </select>
        </label>
        {fgPoLineId ? null : (
          <label className="block text-sm">
            <span className="mb-1 block text-stone-600">Manufacturing run</span>
            <select
              className="w-full rounded-lg border border-stone-300 px-3 py-2"
              value={batchId}
              onChange={(event) => setBatchId(event.target.value)}
            >
              <option value="">Choose</option>
              {batches.map((batch) => (
                <option key={batch.fg_po_line_id} value={batch.fg_po_line_id}>
                  {batch.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-stone-600">Pieces</span>
          <Input
            type="number"
            min="0"
            step="any"
            value={qty}
            onChange={(event) => setQty(event.target.value)}
          />
        </label>
      </div>
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      <Button type="button" onClick={() => void addAllocation()}>
        Add allocation
      </Button>
    </div>
  );
}

function sourceIdentity(source: AllocationSource): string {
  return `${source.shipment_item_id ?? ""}:${source.packaging_po_line_id}`;
}
