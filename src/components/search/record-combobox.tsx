"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  exactRecordMatch,
  recordMatches,
  type RecordOption,
} from "@/lib/search/record-match";

export function RecordCombobox({
  options,
  value,
  onChange,
  placeholder,
  emptyLabel = "None",
  allowEmpty = true,
}: {
  options: RecordOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.id === value) ?? null;
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const text = draft ?? selected?.label ?? "";

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const results = useMemo(
    () =>
      draft == null ? options : options.filter((option) => recordMatches(option, draft)),
    [options, draft],
  );
  const noMatch =
    draft != null &&
    draft.trim().length > 0 &&
    results.length === 0 &&
    exactRecordMatch(options, draft) == null;

  function applyText(next: string) {
    const exact = exactRecordMatch(options, next);
    if (exact) {
      onChange(exact.id);
      setDraft(null);
      setOpen(false);
      return;
    }
    if (!next.trim()) {
      if (allowEmpty) onChange("");
      setDraft(null);
      setOpen(true);
      return;
    }
    setDraft(next);
    setOpen(true);
  }

  function commit() {
    setOpen(false);
    if (draft == null) return;
    const exact = exactRecordMatch(options, draft);
    if (exact) {
      onChange(exact.id);
      setDraft(null);
      return;
    }
    if (!draft.trim()) {
      if (allowEmpty) onChange("");
      setDraft(null);
      return;
    }
    onChange("");
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
        placeholder={placeholder}
        value={text}
        onFocus={() => setOpen(true)}
        onBlur={() => commit()}
        onChange={(event) => applyText(event.target.value)}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData("text");
          if (!pasted) return;
          event.preventDefault();
          applyText(pasted);
        }}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-sm"
          onMouseDown={(event) => event.preventDefault()}
        >
          {allowEmpty ? (
            <li>
              <button
                type="button"
                className="block w-full px-3 py-2 text-left text-sm text-stone-500 hover:bg-stone-50"
                onClick={() => {
                  onChange("");
                  setDraft(null);
                  setOpen(false);
                }}
              >
                {emptyLabel}
              </button>
            </li>
          ) : null}
          {results.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                role="option"
                aria-selected={option.id === value}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-stone-50"
                onClick={() => {
                  onChange(option.id);
                  setDraft(null);
                  setOpen(false);
                }}
              >
                {option.label}
              </button>
            </li>
          ))}
          {noMatch ? <li className="px-3 py-2 text-sm text-rose-700">No match</li> : null}
        </ul>
      ) : null}
      {noMatch && !open ? <p className="mt-1 text-sm text-rose-700">No match</p> : null}
    </div>
  );
}
