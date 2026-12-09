import type { SuiteName } from '../config/suites.ts';
import {
  SUITE_TREE,
  flattenSuiteTree,
  type FlatSuiteTreeEntry,
} from './suiteTree.ts';

export interface SuiteSelectionState {
  readonly direct: readonly SuiteName[];
  readonly unavailable: readonly SuiteName[];
}

export interface CreateSuiteSelectionStateOptions {
  readonly direct?: readonly SuiteName[];
  readonly unavailable?: readonly SuiteName[];
}

const TREE_ENTRIES = flattenSuiteTree(SUITE_TREE);
const SUITE_ORDER = TREE_ENTRIES.flatMap((entry) =>
  entry.kind === 'suite' ? [entry.name] : [],
);

function sortSuites(names: ReadonlySet<SuiteName>): readonly SuiteName[] {
  return SUITE_ORDER.filter((name) => names.has(name));
}

export function createSuiteSelectionState({
  direct = [],
  unavailable = [],
}: CreateSuiteSelectionStateOptions = {}): SuiteSelectionState {
  const unavailableSet = new Set(unavailable);
  return {
    direct: sortSuites(
      new Set(direct.filter((name) => !unavailableSet.has(name))),
    ),
    unavailable: sortSuites(unavailableSet),
  };
}

export interface SuiteSelectionGroupEntry {
  readonly kind: 'group';
  readonly label: string;
  readonly depth: number;
}

export interface SuiteSelectionSuiteEntry {
  readonly kind: 'suite';
  readonly name: SuiteName;
  readonly depth: number;
  readonly direct: boolean;
  readonly selected: boolean;
  readonly locked: boolean;
  readonly disabled: boolean;
}

export type SuiteSelectionEntry =
  | SuiteSelectionGroupEntry
  | SuiteSelectionSuiteEntry;

function suiteEntry(
  state: SuiteSelectionState,
  entry: Extract<FlatSuiteTreeEntry, { kind: 'suite' }>,
): SuiteSelectionSuiteEntry {
  const direct = state.direct.includes(entry.name);
  const disabled = state.unavailable.includes(entry.name);
  const covered = entry.ancestors.some((name) => state.direct.includes(name));
  return {
    kind: 'suite',
    name: entry.name,
    depth: entry.depth,
    direct,
    selected: !disabled && (direct || covered),
    locked: disabled || covered,
    disabled,
  };
}

export function suiteSelectionEntries(
  state: SuiteSelectionState,
): readonly SuiteSelectionEntry[] {
  return TREE_ENTRIES.map((entry) =>
    entry.kind === 'group'
      ? {
          kind: 'group',
          label: entry.label,
          depth: entry.depth,
        }
      : suiteEntry(state, entry),
  );
}

export function toggleSuiteSelection(
  state: SuiteSelectionState,
  name: SuiteName,
): SuiteSelectionState {
  const entry = suiteSelectionEntries(state).find(
    (candidate) => candidate.kind === 'suite' && candidate.name === name,
  );
  if (entry?.kind !== 'suite' || entry.locked) return state;

  const direct = new Set(state.direct);
  if (direct.has(name)) {
    direct.delete(name);
  } else {
    direct.add(name);
  }
  return {
    ...state,
    direct: sortSuites(direct),
  };
}
