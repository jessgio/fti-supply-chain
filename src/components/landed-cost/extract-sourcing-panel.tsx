"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ExtractBatchEditor } from "@/lib/db/extract-allocations";

export function ExtractSourcingPanel({
  fgPoLineId,
  onSaved,
}: {
  fgPoLineId: string;
  onSaved?: () => void;
}) {
  const [editor, setEditor] = useState<ExtractBatchEditor | null>(null);
  const [kg, setKg] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/extract-allocations?fgPoLineId=${fgPoLineId}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Failed to load extracts");
    setEditor(data);
    const next: Record<string, string> = {};
    for (const allocation of (data.allocations ?? []) as ExtractBatchEditor["allocations"]) {
      const key = allocation.historicalPurchaseId
        ? `hist:${allocation.historicalPurchaseId}`
        : allocation.extractPoLineId;
      if (key) next[key] = String(allocation.kg);
    }
    setKg(next);
  }, [fgPoLineId]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/extract-allocations?fgPoLineId=${fgPoLineId}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load extracts");
        if (cancelled) return;
        setEditor(data);
        const next: Record<string, string> = {};
        for (const allocation of (data.allocations ?? []) as ExtractBatchEditor["allocations"]) {
          const key = allocation.historicalPurchaseId
            ? `hist:${allocation.historicalPurchaseId}`
            : allocation.extractPoLineId;
          if (key) next[key] = String(allocation.kg);
        }
        setKg(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load extracts");
      });
    return () => {
      cancelled = true;
    };
  }, [fgPoLineId]);

  async function saveSource(extractId: string, source: string) {
    setError(null);
    const res = await fetch("/api/extract-allocations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "sourcing",
        fg_po_line_id: fgPoLineId,
        extract_id: extractId,
        source,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not save");
      return;
    }
    await load().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Failed to reload");
    });
    onSaved?.();
  }

  async function saveLot(lot: ExtractBatchEditor["lots"][number]) {
    setError(null);
    const amount = Number(kg[lot.key]);
    if (!(amount > 0)) {
      const existing = editor?.allocations.find(
        (row) =>
          row.extractPoLineId === lot.poLineId &&
          row.historicalPurchaseId === lot.historicalPurchaseId,
      );
      if (!existing) return;
      const res = await fetch(`/api/extract-allocations/${existing.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not remove the allocation");
        return;
      }
    } else {
      const res = await fetch("/api/extract-allocations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fg_po_line_id: fgPoLineId,
          extract_po_line_id: lot.poLineId,
          historical_extract_purchase_id: lot.historicalPurchaseId,
          kg: amount,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not save the allocation");
        return;
      }
    }
    await load().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Failed to reload");
    });
    onSaved?.();
  }

  if (!editor) {
    return error ? <p className="text-sm text-rose-700">{error}</p> : null;
  }
  if (editor.extracts.length === 0) return null;

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium text-stone-900">Extract sourcing</h3>
        <p className="text-sm text-stone-600">
          Choose who supplied each extract on this run. FTI-supplied extract uses a
          lot you assign, or the average price of purchases received by the run date.
          Manufacturer-supplied extract is already in the filling price.
        </p>
      </div>
      {editor.extracts.map((extract) => {
        const lots = editor.lots.filter((lot) => lot.extractId === extract.extractId);
        const value = extract.source ?? "";
        return (
          <div key={extract.extractId} className="rounded-lg border border-stone-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-medium text-stone-900">{extract.name}</div>
                <div className="text-xs text-stone-500">
                  {extract.itemNo} · {extract.kgPerUnit} kg per piece
                  {extract.inferredFti && !extract.source
                    ? " · delivery note suggests FTI supplied this"
                    : ""}
                </div>
              </div>
              <select
                className="h-9 rounded-lg border border-stone-300 bg-white px-2 text-sm"
                value={value}
                aria-label={`Who supplied ${extract.name}`}
                onChange={(event) => void saveSource(extract.extractId, event.target.value)}
              >
                <option value="">Not set</option>
                <option value="fti">FTI-supplied</option>
                <option value="manufacturer">Manufacturer-supplied</option>
              </select>
            </div>
            {value === "fti" ? (
              lots.length === 0 ? (
                <p className="mt-2 text-sm text-stone-500">No received purchase of this extract yet.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {lots.map((lot) => (
                    <li key={lot.key} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 text-stone-700">
                        {lot.label}: {lot.receivedKg} kg received, {lot.allocatedKg} kg allocated
                        {lot.unitCost ? `, ${lot.unitCost} ${lot.currency}/kg` : ""}
                      </span>
                      <Input
                        className="h-8 w-24"
                        type="number"
                        min="0"
                        step="any"
                        placeholder="kg"
                        value={kg[lot.key] ?? ""}
                        onChange={(event) =>
                          setKg((current) => ({ ...current, [lot.key]: event.target.value }))
                        }
                      />
                      <Button type="button" size="sm" onClick={() => void saveLot(lot)}>
                        Save kg
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </div>
        );
      })}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
    </div>
  );
}
