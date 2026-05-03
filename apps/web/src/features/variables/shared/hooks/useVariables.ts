/**
 * Variable store reactive hooks against `@repo/workspace`.
 *
 * Reads go through `useSyncExternalStore` subscribing to the store's own
 * listener. Writes are wrapped in `doc.labeledTransact(...)` so each named
 * action lands as one undo entry.
 *
 * Composite operations (bulk rename, group rename, etc.) are implemented
 * here as hook-level wrappers: one labeled transaction + multiple store
 * calls + a single propagation pass. Matches the legacy `mutateVariables`
 * pattern from the old Zustand store.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type {
  Variable,
  VariableSet,
  VariableMode,
  VariableCollection,
  SetStatus as EngineSetStatus,
  RemapReport,
} from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { VariableStore } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  propagateVariableChange,
  propagateVariableModeChange,
} from '../operations/propagation';
import { renameVariableWithConsumers } from '../operations/renameConsumers';

export type SetStatus = EngineSetStatus;

/**
 * Subscribe to the variable store's version counter. Returns a stable
 * primitive that bumps on every mutation, driving memoized selectors.
 */
export function useVariableVersion(): number {
  const doc = useWorkspaceDoc();
  return useSyncExternalStore(
    useCallback((cb) => doc.variableStore.subscribe(cb), [doc]),
    useCallback(() => doc.variableStore.getVersion(), [doc]),
  );
}

/** Variable-store actions. Stable function refs — no re-renders. */
export function useVariableActions() {
  const doc = useWorkspaceDoc();

  // Store the doc + variableStore on memoized refs. The whole actions
  // object is stable per-doc.
  return useMemo(() => {
    const store = doc.variableStore;
    const transact = (label: string, fn: () => void) => doc.labeledTransact(label, fn);

    return {
      addVariableSet: (variableSet: VariableSet) =>
        transact('Add variable set', () => store.addSet(variableSet)),

      updateVariableSet: (id: string, partial: Partial<Omit<VariableSet, 'id'>>) =>
        transact('Rename variable set', () => store.updateSet(id, partial)),

      removeVariableSet: (id: string) =>
        transact('Delete variable set', () => store.removeSet(id)),

      reorderVariableSets: (newOrder: string[]) =>
        transact('Reorder variable sets', () => {
          store.reorderSets(newOrder);
          propagateVariableModeChange(doc);
        }),

      setVariableSetStatus: (id: string, status: SetStatus) =>
        transact('Change set status', () => {
          store.setSetStatus(id, status);
          // Manual override exits theme context; clear active modes and
          // re-derive statuses in a single undoable step.
          store.clearAllActiveVariableModes();
          propagateVariableModeChange(doc);
        }),

      setVariable: (setId: string, path: string, variable: Variable) =>
        transact('Edit variable', () => {
          store.setVariable(setId, path, variable);
          propagateVariableChange(doc, new Set([path]));
        }),

      removeVariable: (setId: string, path: string) =>
        transact('Delete variable', () => {
          store.removeVariable(setId, path);
          propagateVariableChange(doc, new Set([path]));
        }),

      renameVariable: (
        setId: string,
        oldPath: string,
        newPath: string,
        opts: { updateConsumers: boolean },
      ): RemapReport => {
        let report: RemapReport = {
          oldPath,
          newPath,
          variablesUpdated: [],
          nodesUpdated: [],
          conflict: false,
        };
        transact('Rename variable', () => {
          report = renameVariableWithConsumers(doc, setId, oldPath, newPath, opts);
          if (!report.conflict) {
            propagateVariableChange(doc, new Set([oldPath, newPath]));
          }
        });
        return report;
      },

      updateVariableAtomic: (
        setId: string,
        oldPath: string,
        newPath: string,
        variable: Variable,
        opts: { updateConsumers: boolean } = { updateConsumers: true },
      ): { conflict: boolean } => {
        let conflict = false;
        transact('Edit variable', () => {
          if (oldPath !== newPath) {
            if (opts.updateConsumers) {
              const report = renameVariableWithConsumers(doc, setId, oldPath, newPath, opts);
              if (report.conflict) {
                conflict = true;
                return;
              }
            } else {
              const { conflict: c } = store.renameVariable(setId, oldPath, newPath);
              if (c) {
                conflict = true;
                return;
              }
            }
          }
          store.setVariable(setId, newPath, variable);
          propagateVariableChange(doc, new Set([oldPath, newPath]));
        });
        return { conflict };
      },

      bulkRenameVariables: (
        setId: string,
        pairs: Array<{ oldPath: string; newPath: string }>,
      ): {
        variablesUpdated: string[];
        nodesUpdated: string[];
        conflicts: Array<{ oldPath: string; newPath: string }>;
      } => {
        const result = {
          variablesUpdated: [] as string[],
          nodesUpdated: [] as string[],
          conflicts: [] as Array<{ oldPath: string; newPath: string }>,
        };
        transact(`Bulk rename ${pairs.length} variables`, () => {
          const touched = new Set<string>();
          for (const { oldPath, newPath } of pairs) {
            if (oldPath === newPath) continue;
            const { conflict } = store.renameVariable(setId, oldPath, newPath);
            if (conflict) {
              result.conflicts.push({ oldPath, newPath });
              continue;
            }
            touched.add(oldPath);
            touched.add(newPath);
          }
          propagateVariableChange(doc, touched);
        });
        return result;
      },

      renameVariableGroup: (
        setId: string,
        oldPrefix: string,
        newPrefix: string,
      ): { variablesUpdated: string[]; nodesUpdated: string[] } => {
        const out = { variablesUpdated: [] as string[], nodesUpdated: [] as string[] };
        transact(`Rename group ${oldPrefix}`, () => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = Object.keys(variableSet.variables).filter(
            (p) => p === oldPrefix || p.startsWith(oldPrefix + '.'),
          );
          const touched = new Set<string>();
          for (const oldPath of matching) {
            const newPath = newPrefix + oldPath.slice(oldPrefix.length);
            const { conflict } = store.renameVariable(setId, oldPath, newPath);
            if (!conflict) {
              out.variablesUpdated.push(newPath);
              touched.add(oldPath);
              touched.add(newPath);
            }
          }
          propagateVariableChange(doc, touched);
        });
        return out;
      },

      duplicateVariableGroup: (setId: string, prefix: string) =>
        transact(`Duplicate group ${prefix}`, () => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = Object.entries(variableSet.variables).filter(
            ([p]) => p === prefix || p.startsWith(prefix + '.'),
          );
          let newPrefix = `${prefix}-copy`;
          let i = 1;
          while (
            Object.keys(variableSet.variables).some(
              (p) => p === newPrefix || p.startsWith(newPrefix + '.'),
            )
          ) {
            i++;
            newPrefix = `${prefix}-copy-${i}`;
          }
          for (const [oldPath, variable] of matching) {
            const newPath = newPrefix + oldPath.slice(prefix.length);
            store.setVariable(setId, newPath, {
              ...structuredClone(variable),
              name: newPath,
            });
          }
        }),

      deleteVariableGroup: (setId: string, prefix: string) =>
        transact(`Delete group ${prefix}`, () => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = Object.keys(variableSet.variables).filter(
            (p) => p === prefix || p.startsWith(prefix + '.'),
          );
          for (const oldPath of matching) {
            store.removeVariable(setId, oldPath);
          }
          propagateVariableChange(doc, new Set(matching));
        }),

      addVariableMode: (mode: VariableMode) =>
        transact('Add mode', () => store.addVariableMode(mode)),

      updateVariableMode: (id: string, partial: Partial<Omit<VariableMode, 'id'>>) =>
        transact('Update mode', () => store.updateVariableMode(id, partial)),

      removeVariableMode: (id: string) =>
        transact('Delete mode', () => store.removeVariableMode(id)),

      addVariableCollection: (collection: VariableCollection) =>
        transact('Add collection', () =>
          store.addVariableCollection(collection),
        ),

      updateVariableCollection: (
        id: string,
        partial: Partial<Omit<VariableCollection, 'id'>>,
      ) =>
        transact('Update collection', () =>
          store.updateVariableCollection(id, partial),
        ),

      removeVariableCollection: (id: string) =>
        transact('Delete collection', () => store.removeVariableCollection(id)),

      setActiveVariableMode: (collectionId: string, modeId: string) =>
        transact('Switch mode', () => {
          store.setActiveVariableMode(collectionId, modeId);
          store.applySetStatusesFromActiveModes();
          propagateVariableModeChange(doc);
        }),

      clearActiveVariableMode: (collectionId: string) =>
        transact('Clear mode', () => {
          store.clearActiveVariableMode(collectionId);
          store.applySetStatusesFromActiveModes();
          propagateVariableModeChange(doc);
        }),

      setBaseFontSize: (value: number) =>
        transact('Change base font size', () => {
          store.setBaseFontSize(value);
          propagateVariableModeChange(doc);
        }),
    };
  }, [doc]);
}

// ---------------------------------------------------------------------------
// Snapshot helper — re-read the store each time the version bumps.
// ---------------------------------------------------------------------------

function useVariableSnapshot<T>(
  selector: (store: VariableStore, doc: WorkspaceDoc) => T,
): T {
  const doc = useWorkspaceDoc();
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => selector(doc.variableStore, doc), [doc, v, selector]);
}

// ---------------------------------------------------------------------------
// Read hooks
// ---------------------------------------------------------------------------

const selectBaseFontSize = (store: VariableStore) => store.getBaseFontSize();
export function useBaseFontSize(): [number, (v: number) => void] {
  const value = useVariableSnapshot(selectBaseFontSize);
  const { setBaseFontSize } = useVariableActions();
  return [value, setBaseFontSize];
}

const selectSets = (store: VariableStore) => new Map(store.getSets());
export function useVariableSets(): ReadonlyMap<string, VariableSet> {
  return useVariableSnapshot(selectSets);
}

export function useOrderedSets(): readonly VariableSet[] {
  const setOrder = useSetOrder();
  const sets = useVariableSets();
  return useMemo(
    () =>
      setOrder
        .map((id) => sets.get(id))
        .filter((s): s is VariableSet => !!s),
    [setOrder, sets],
  );
}

export function useVariableSet(setId: string): VariableSet | undefined {
  const selector = useCallback((store: VariableStore) => store.getSet(setId), [setId]);
  return useVariableSnapshot(selector);
}

const selectModes = (store: VariableStore) => new Map(store.getVariableModes());
export function useVariableModes(): ReadonlyMap<string, VariableMode> {
  return useVariableSnapshot(selectModes);
}

const selectCollections = (store: VariableStore) =>
  new Map(store.getVariableCollections());
export function useVariableCollections(): ReadonlyMap<string, VariableCollection> {
  return useVariableSnapshot(selectCollections);
}

const selectActiveModes = (store: VariableStore) =>
  new Map(store.getActiveVariableModes());
export function useActiveVariableModes(): ReadonlyMap<string, string> {
  return useVariableSnapshot(selectActiveModes);
}

const selectSetOrder = (store: VariableStore) => [...store.getSetOrder()];
export function useSetOrder(): readonly string[] {
  return useVariableSnapshot(selectSetOrder);
}

const selectSetStatuses = (store: VariableStore) => {
  const statuses = new Map<string, SetStatus>();
  for (const setId of store.getSetOrder()) {
    statuses.set(setId, store.getSetStatus(setId));
  }
  return statuses;
};
export function useSetStatuses(): ReadonlyMap<string, SetStatus> {
  return useVariableSnapshot(selectSetStatuses);
}

export function useNodeHasUnresolvedBinding(path: string | undefined): boolean {
  const selector = useCallback(
    (store: VariableStore) => (path ? !store.getEnabledPaths().has(path) : false),
    [path],
  );
  return useVariableSnapshot(selector);
}
