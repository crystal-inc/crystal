/**
 * Variable store reactive hooks against `@repo/workspace`.
 *
 * Reads go through `useSyncExternalStore` subscribing to the store's own
 * listener. Writes are wrapped in `doc.atomic(...)` so each named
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
  VariableStore,
  VariableId,
  VariablePathResult,
  VariableLocationResult,
} from '@repo/engine/variables';
import { createVariableId, VariableBatchRenameError } from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  type WorkspaceDoc,
  propagateValueSources,
  propagateAllValueSources,
  renameVariableWithConsumers,
} from '@repo/workspace';

export type SetStatus = EngineSetStatus;

export class VariableEditPreconditionError extends Error {
  readonly code = 'VariableEditPreconditionFailed' as const;

  constructor() {
    super('The selected variable changed before the edit could be saved');
    this.name = 'VariableEditPreconditionError';
  }
}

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
    const transact = (label: string, fn: () => void) => doc.atomic(label, fn);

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
          propagateAllValueSources(doc);
        }),

      setVariableSetStatus: (id: string, status: SetStatus) =>
        transact('Change set status', () => {
          store.setSetStatus(id, status);
          // Manual override exits theme context; clear active modes and
          // re-derive statuses in a single undoable step.
          store.clearAllActiveVariableModes();
          propagateAllValueSources(doc);
        }),

      setVariable: (setId: string, path: string, variable: Variable) =>
        transact('Edit variable', () => {
          const variableId = variable.id ?? findVariableId(store, setId, path) ?? createVariableId();
          assertMutationSucceeded(store.setVariable(setId, variableId, {
            ...variable,
            id: variableId,
            setId,
            path,
          }));
          propagateValueSources(doc, new Set([path]));
        }),

      removeVariable: (setId: string, path: string) =>
        transact('Delete variable', () => {
          const variableId = findVariableId(store, setId, path);
          if (!variableId) return;
          assertVariableRemovalSucceeded(store.removeVariable(variableId));
          propagateValueSources(doc, new Set([path]));
        }),

      renameVariable: (
        setId: string,
        oldPath: string,
        newPath: string,
        opts: { updateConsumers: boolean },
      ): Promise<RemapReport> =>
        doc.atomic('Rename variable', () => {
          const variableId = requireVariableId(store, setId, oldPath);
          const report = renameVariableWithConsumers(doc, variableId, oldPath, newPath, opts);
          if (!report.conflict) {
            propagateValueSources(doc, new Set([oldPath, newPath]));
          }
          return report;
        }),

      updateVariableAtomic: (input: {
        variableId: VariableId;
        setId: string;
        expectedPath: string;
        newPath: string;
        variable: Variable;
        opts?: { updateConsumers: boolean };
      },
      ): Promise<{ conflict: boolean }> =>
        doc.atomic('Edit variable', () => {
          const located = store.getVariableLocation(input.variableId);
          const pathOwner = store.getVariableAtPath(input.setId, input.expectedPath);
          if (
            located.kind !== 'Found'
            || located.location.setId !== input.setId
            || located.location.path !== input.expectedPath
            || pathOwner.kind !== 'Found'
            || pathOwner.variableId !== input.variableId
          ) {
            throw new VariableEditPreconditionError();
          }
          if (input.expectedPath !== input.newPath) {
            const report = renameVariableWithConsumers(
              doc,
              input.variableId,
              input.expectedPath,
              input.newPath,
              input.opts ?? { updateConsumers: true },
            );
            if (report.conflict) {
              return { conflict: true };
            }
          }
          assertMutationSucceeded(store.setVariable(input.setId, input.variableId, {
            ...input.variable,
            id: input.variableId,
            setId: input.setId,
            path: input.newPath,
          }));
          propagateValueSources(doc, new Set([input.expectedPath, input.newPath]));
          return { conflict: false };
        }),

      bulkRenameVariables: (
        setId: string,
        pairs: Array<{ oldPath: string; newPath: string }>,
      ): Promise<{
        variablesUpdated: string[];
        nodesUpdated: string[];
        conflicts: Array<{ oldPath: string; newPath: string }>;
      }> =>
        doc.atomic(`Bulk rename ${pairs.length} variables`, () => {
          const result = {
            variablesUpdated: [] as string[],
            nodesUpdated: [] as string[],
            conflicts: [] as Array<{ oldPath: string; newPath: string }>,
          };
          const touched = new Set<string>();
          for (const { oldPath, newPath } of pairs) {
            if (oldPath === newPath) continue;
            const variableId = findVariableId(store, setId, oldPath);
            if (!variableId) {
              result.conflicts.push({ oldPath, newPath });
              continue;
            }
            const renamed = store.renameVariable(variableId, oldPath, newPath);
            if (!renamed.ok) {
              result.conflicts.push({ oldPath, newPath });
              continue;
            }
            result.variablesUpdated.push(newPath);
            touched.add(oldPath);
            touched.add(newPath);
          }
          propagateValueSources(doc, touched);
          return result;
        }),

      renameVariableGroup: (
        setId: string,
        oldPrefix: string,
        newPrefix: string,
      ): Promise<{ variablesUpdated: string[]; nodesUpdated: string[] }> =>
        doc.atomic(`Rename group ${oldPrefix}`, () => {
          const out = { variablesUpdated: [] as string[], nodesUpdated: [] as string[] };
          const variableSet = store.getSet(setId);
          if (!variableSet) return out;
          const matching = Object.entries(variableSet.variables).flatMap(([variableId, variable]) => {
            const path = variable.path ?? variable.name;
            if (!variable.id) throw new Error(`MissingVariableId: ${setId}/${variableId}`);
            return path === oldPrefix || path.startsWith(oldPrefix + '.')
              ? [{ variableId: variable.id, path }]
              : [];
          });
          const moves = matching.map(({ variableId, path }) => ({
            variableId,
            expectedPath: path,
            newPath: newPrefix + path.slice(oldPrefix.length),
          }));
          const renamed = store.renameVariablesBatch(setId, moves);
          if (!renamed.ok) throw new VariableBatchRenameError(renamed);
          const touched = new Set<string>();
          for (const { path: oldPath } of matching) {
            const newPath = newPrefix + oldPath.slice(oldPrefix.length);
            out.variablesUpdated.push(newPath);
            touched.add(oldPath);
            touched.add(newPath);
          }
          propagateValueSources(doc, touched);
          return out;
        }),

      duplicateVariableGroup: (setId: string, prefix: string) =>
        transact(`Duplicate group ${prefix}`, () => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = Object.values(variableSet.variables).flatMap((variable) => {
            const path = variable.path ?? variable.name;
            return path === prefix || path.startsWith(prefix + '.') ? [{ variable, path }] : [];
          });
          let newPrefix = `${prefix}-copy`;
          let i = 1;
          while (
            Object.values(variableSet.variables).some(
              (variable) => {
                const path = variable.path ?? variable.name;
                return path === newPrefix || path.startsWith(newPrefix + '.');
              },
            )
          ) {
            i++;
            newPrefix = `${prefix}-copy-${i}`;
          }
          for (const { variable, path: oldPath } of matching) {
            if (!variable.id) throw new Error(`MissingVariableId: ${setId}/${oldPath}`);
            const newPath = newPrefix + oldPath.slice(prefix.length);
            assertMutationSucceeded(store.duplicateVariableAsNew({
              variableId: variable.id,
              destination: { setId, path: newPath },
            }));
          }
        }),

      deleteVariableGroup: (setId: string, prefix: string) =>
        transact(`Delete group ${prefix}`, () => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = Object.values(variableSet.variables).flatMap((variable) => {
            const path = variable.path ?? variable.name;
            return path === prefix || path.startsWith(prefix + '.') ? [{ variable, path }] : [];
          });
          for (const { variable, path } of matching) {
            if (!variable.id) throw new Error(`MissingVariableId: ${setId}/${path}`);
            assertVariableRemovalSucceeded(store.removeVariable(variable.id));
          }
          propagateValueSources(doc, new Set(matching.map(({ path }) => path)));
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
          propagateAllValueSources(doc);
        }),

      clearActiveVariableMode: (collectionId: string) =>
        transact('Clear mode', () => {
          store.clearActiveVariableMode(collectionId);
          store.applySetStatusesFromActiveModes();
          propagateAllValueSources(doc);
        }),

      setBaseFontSize: (value: number) =>
        transact('Change base font size', () => {
          store.setBaseFontSize(value);
          propagateAllValueSources(doc);
        }),
    };
  }, [doc]);
}

function findVariableId(store: VariableStore, setId: string, path: string): VariableId | null {
  const result = store.getVariableAtPath(setId, path);
  if (result.kind === 'Missing') return null;
  if (result.kind === 'VariablePathConflict') {
    throw new Error(`VariablePathConflict: ${result.variableIds.join(', ')}`);
  }
  return result.variableId;
}

function requireVariableId(store: VariableStore, setId: string, path: string): VariableId {
  const variableId = findVariableId(store, setId, path);
  if (!variableId) throw new Error(`MissingVariable: ${setId}/${path}`);
  return variableId;
}

function assertMutationSucceeded(
  result: { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly conflictingIds?: readonly VariableId[] },
): void {
  if (result.ok) return;
  const ids = result.conflictingIds;
  throw new Error(ids ? `${result.reason}: ${ids.join(', ')}` : result.reason);
}

function assertVariableRemovalSucceeded(
  result: { readonly kind: string; readonly variableIds?: readonly VariableId[] },
): void {
  if (result.kind === 'Found') return;
  const ids = result.variableIds;
  throw new Error(ids ? `${result.kind}: ${ids.join(', ')}` : result.kind);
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

export type VariableAtPathLookup =
  | Extract<VariablePathResult, { readonly kind: 'Missing' | 'VariablePathConflict' }>
  | (Extract<VariablePathResult, { readonly kind: 'Found' }> & {
      readonly variable: Variable;
    });

/** Canonical reactive visible-path lookup; never selects by object iteration order. */
export function useVariableAtPath(setId: string, path: string | null): VariableAtPathLookup {
  const selector = useCallback((store: VariableStore): VariableAtPathLookup => {
    if (path === null) return { kind: 'Missing', setId, path: '' };
    const located = store.getVariableAtPath(setId, path);
    if (located.kind !== 'Found') return located;
    const variable = store.getVariable(located.variableId);
    return variable
      ? { ...located, variable }
      : { kind: 'Missing', setId, path };
  }, [path, setId]);
  return useVariableSnapshot(selector);
}

export type VariableByIdLookup =
  | { readonly kind: 'Missing'; readonly variableId: VariableId | null }
  | (Extract<VariableLocationResult, { readonly kind: 'Found' }> & {
      readonly variable: Variable;
    })
  | Extract<VariableLocationResult, { readonly kind: 'VariableLocationConflict' }>;

/** Canonical reactive identity lookup; never falls back to a visible path. */
export function useVariableById(variableId: VariableId | null): VariableByIdLookup {
  const selector = useCallback((store: VariableStore): VariableByIdLookup => {
    if (variableId === null) return { kind: 'Missing', variableId };
    const located = store.getVariableLocation(variableId);
    if (located.kind !== 'Found') return located;
    const pathOwner = store.getVariableAtPath(
      located.location.setId,
      located.location.path,
    );
    const variable = store.getVariable(variableId);
    return pathOwner.kind === 'Found' && pathOwner.variableId === variableId && variable
      ? { ...located, variable }
      : {
          kind: 'VariableLocationConflict',
          variableId,
          locations: [located.location],
        };
  }, [variableId]);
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
