"use client";

import { useId, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  comboboxBlur,
  comboboxClear,
  comboboxResults,
  comboboxText,
  comboboxType,
  type ComboboxState,
} from "@/lib/search/combobox-state";
import { exactRecordMatch, type RecordOption } from "@/lib/search/record-match";
import { cn } from "@/lib/utils";

export function RecordCombobox({
  options,
  value,
  onChange,
  placeholder,
  emptyLabel = "None",
  allowEmpty = true,
  preferredIds,
}: {
  options: RecordOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
  /** When set, an empty field lists only these records. Typing still searches every option. */
  preferredIds?: string[];
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [state, setState] = useState<ComboboxState>({
    query: null,
    selectedId: value,
    open: false,
  });

  if (!focused && value !== state.selectedId) {
    setState({ query: null, selectedId: value, open: false });
  }

  const text = comboboxText(state, options);
  const results = comboboxResults(state, options, preferredIds);
  const noMatch =
    state.query != null &&
    state.query.trim().length > 0 &&
    results.length === 0 &&
    exactRecordMatch(options, state.query) == null;

  function apply(next: ComboboxState) {
    setState(next);
    if (next.selectedId !== state.selectedId) onChange(next.selectedId);
  }

  function choose(id: string) {
    inputRef.current?.focus();
    if (!id) {
      apply(comboboxClear(allowEmpty, state.selectedId));
      return;
    }
    apply({ query: null, selectedId: id, open: false });
  }

  return (
    <div>
      <div ref={rootRef} className={cn("relative", state.open && "z-30")}>
        <Input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={state.open}
          aria-controls={listId}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={text ? "pr-16" : "pr-9"}
          placeholder={placeholder}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next && rootRef.current?.contains(next)) return;
            setFocused(false);
            apply(comboboxBlur(state, options, allowEmpty));
          }}
          onChange={(event) => apply(comboboxType(state, options, event.target.value, allowEmpty))}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!pasted) return;
            event.preventDefault();
            apply(comboboxType(state, options, pasted, allowEmpty));
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setState((current) => ({ ...current, open: true }));
              return;
            }
            if (event.key === "Escape" && state.open) {
              event.preventDefault();
              event.stopPropagation();
              setState((current) => ({ ...current, open: false }));
            }
          }}
        />
        {text ? (
          <button
            type="button"
            aria-label="Clear"
            className="absolute right-8 top-2 rounded p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose("")}
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Show suggestions"
          className="absolute right-1 top-2 rounded p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            inputRef.current?.focus();
            setState((current) => ({ ...current, open: !current.open }));
          }}
        >
          <ChevronDown className="h-4 w-4" />
        </button>
        {state.open ? (
          <ul
            id={listId}
            role="listbox"
            className="absolute left-0 top-full z-30 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-sm"
          >
            {allowEmpty ? (
              <li>
                <div
                  role="option"
                  aria-selected={value === ""}
                  className="cursor-pointer px-3 py-2 text-sm text-stone-500 hover:bg-stone-50"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose("")}
                >
                  {emptyLabel}
                </div>
              </li>
            ) : null}
            {results.map((option) => (
              <li key={option.id}>
                <div
                  role="option"
                  aria-selected={option.id === value}
                  className="cursor-pointer px-3 py-2 text-left text-sm hover:bg-stone-50"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option.id)}
                >
                  {option.label}
                </div>
              </li>
            ))}
            {noMatch ? <li className="px-3 py-2 text-sm text-rose-700">No match</li> : null}
          </ul>
        ) : null}
      </div>
      {noMatch && !state.open ? <p className="mt-1 text-sm text-rose-700">No match</p> : null}
    </div>
  );
}
