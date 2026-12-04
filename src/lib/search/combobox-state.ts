import {
  exactRecordMatch,
  recordMatches,
  type RecordOption,
} from "@/lib/search/record-match";

export interface ComboboxState {
  /** What the user is typing. Null shows the selected option's label. */
  query: string | null;
  selectedId: string;
  open: boolean;
}

export function comboboxText(state: ComboboxState, options: RecordOption[]): string {
  if (state.query != null) return state.query;
  return options.find((option) => option.id === state.selectedId)?.label ?? "";
}

export function comboboxResults(
  state: ComboboxState,
  options: RecordOption[],
  preferredIds?: string[],
): RecordOption[] {
  const query = state.query?.trim() ?? "";
  if (!query) {
    if (!preferredIds) return options;
    const preferred = new Set(preferredIds);
    return options.filter((option) => preferred.has(option.id));
  }
  return options.filter((option) => recordMatches(option, query));
}

/** Apply a typed or pasted value. An exact shipment or PO number selects that record. */
export function comboboxType(
  state: ComboboxState,
  options: RecordOption[],
  next: string,
  allowEmpty: boolean,
): ComboboxState {
  const exact = exactRecordMatch(options, next);
  if (exact) return { query: null, selectedId: exact.id, open: false };
  if (!next.trim()) {
    return {
      query: "",
      selectedId: allowEmpty ? "" : state.selectedId,
      open: true,
    };
  }
  return {
    query: next,
    selectedId: allowEmpty ? "" : state.selectedId,
    open: true,
  };
}

/** Leave the field. A partial value stays visible and is not saved as the previous record. */
export function comboboxBlur(
  state: ComboboxState,
  options: RecordOption[],
  allowEmpty: boolean,
): ComboboxState {
  if (state.query == null) return { ...state, open: false };
  const exact = exactRecordMatch(options, state.query);
  if (exact) return { query: null, selectedId: exact.id, open: false };
  if (!state.query.trim() || !allowEmpty) {
    return {
      query: null,
      selectedId: allowEmpty ? "" : state.selectedId,
      open: false,
    };
  }
  return { query: state.query, selectedId: "", open: false };
}

export function comboboxClear(allowEmpty: boolean, selectedId: string): ComboboxState {
  return {
    query: null,
    selectedId: allowEmpty ? "" : selectedId,
    open: false,
  };
}
