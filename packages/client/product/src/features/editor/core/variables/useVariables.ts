/**
 * Variable store reactive hooks against `@repo/workspace`.
 *
 * Reads go through `useSyncExternalStore` subscribing to the store's own
 * listener. Writes receive an expiring variable capability from the shared
 * workspace action boundary, so each named action lands as one undo entry.
 *
 * Composite operations (bulk rename, group rename, etc.) are implemented
 * here as hook-level wrappers: one labeled transaction + multiple store
 * calls + a single propagation pass.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { deepFreeze } from '@repo/shared';
import type {
  Variable,
  VariableSet,
  MaterializedVariable,
  MaterializedVariableSet,
  VariableMode,
  VariableCollection,
  Theme,
  ThemeGroup,
  TokenSetStatus,
  RemapReport,
  VariableStore,
  VariableId,
  VariablePathResult,
  VariableLocationResult,
  VariableMoveResult,
  VariableRemoveResult,
  VariableSetCreateResult,
  VariableSetReorderResult,
  VariableSetUpdateResult,
  VariableWriteResult,
  VariableModeCreateResult,
  VariableModeUpdateResult,
  VariableCollectionCreateResult,
  VariableCollectionUpdateResult,
} from '@repo/engine/variables';
import {
  allocateDuplicateGroupPrefix,
  createVariableId,
  VariableBatchDuplicateError,
  VariableBatchRemoveError,
  VariableBatchRenameError,
} from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  type WorkspaceDoc,
  type WorkspaceMutationContext,
  propagateValueSources,
  propagateAllValueSources,
  createToken as createWorkspaceToken,
  createTheme as createWorkspaceTheme,
  createThemeGroup as createWorkspaceThemeGroup,
  deleteTheme as deleteWorkspaceTheme,
  deleteThemeGroup as deleteWorkspaceThemeGroup,
  editTheme as editWorkspaceTheme,
  renameThemeGroup as renameWorkspaceThemeGroup,
  deleteTokenSet,
  duplicateTokenSet,
  selectTheme as selectWorkspaceTheme,
  setManualTokenSetStatus,
  unselectTheme as unselectWorkspaceTheme,
  renameVariableWithConsumers,
  renameVariablesWithConsumersBatch,
} from '@repo/workspace';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

function freezePublicResult<T extends object>(result: T): T {
  return deepFreeze(result);
}

export type SetStatus = TokenSetStatus;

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
    const transact = <T>(
      label: string,
      fn: (
        variables: VariableStore,
        mutation: WorkspaceMutationContext,
      ) => T | Promise<T>,
    ) =>
      runWorkspaceAction(doc, label, (mutation) =>
        fn(mutation.variables(), mutation),
      );
    const selectTheme = (groupId: string, themeId: string) =>
      transact('Switch theme', (_store, mutation) =>
        assertThemeMutationSucceeded(
          selectWorkspaceTheme(doc, mutation, groupId, themeId),
        ),
      );
    const unselectTheme = (groupId: string) =>
      transact('Clear theme', (_store, mutation) =>
        assertThemeMutationSucceeded(
          unselectWorkspaceTheme(doc, mutation, groupId),
        ),
      );

    return {
      addVariableSet: (variableSet: VariableSet) =>
        transact('Add variable set', (store) =>
          assertMutationSucceeded(store.addSet(variableSet)),
        ),

      updateVariableSet: (
        id: string,
        partial: Partial<Omit<VariableSet, 'id'>>,
      ) =>
        transact('Rename variable set', (store) =>
          assertMutationSucceeded(store.updateSet(id, partial)),
        ),

      removeVariableSet: (id: string) =>
        transact('Delete variable set', (_store, mutation) =>
          assertThemeMutationSucceeded(deleteTokenSet(doc, mutation, id)),
        ),

      /** §10.4: the ONE duplicate-Set command, shared by both surfaces.
       *  Answers with the new Set's id so the caller can select it. */
      duplicateVariableSet: (id: string): Promise<string> =>
        transact(
          'Duplicate Token Set',
          (_store, mutation) =>
            assertThemeMutationSucceeded(duplicateTokenSet(doc, mutation, id))
              .setId,
        ),

      reorderVariableSets: (newOrder: string[]) =>
        transact('Reorder variable sets', (store, mutation) => {
          assertMutationSucceeded(store.reorderSets(newOrder));
          propagateAllValueSources(doc, mutation);
        }),

      setVariableSetStatus: (id: string, status: SetStatus) =>
        transact('Change set status', (_store, mutation) =>
          assertThemeMutationSucceeded(
            setManualTokenSetStatus(doc, mutation, id, status),
          ),
        ),

      setVariable: (setId: string | null, path: string, variable: Variable) =>
        transact('Edit variable', (_store, mutation) => {
          const variableId = variable.id ?? createVariableId();
          const created = createWorkspaceToken(mutation, {
            selectedSetId: setId,
            tokenId: variableId,
            path,
            token: variable,
          });
          if (created.ok) {
            propagateValueSources(doc, mutation, new Set([path]));
          }
          return created;
        }),

      removeVariable: (setId: string, path: string) =>
        transact('Delete variable', (store, mutation) => {
          const variableId = findVariableId(store, setId, path);
          if (!variableId) return;
          assertVariableRemovalSucceeded(store.removeVariable(variableId));
          propagateValueSources(doc, mutation, new Set([path]));
        }),

      renameVariable: (
        setId: string,
        oldPath: string,
        newPath: string,
        opts: { updateConsumers: boolean },
      ): Promise<RemapReport> =>
        transact('Rename variable', (store, mutation) => {
          const variableId = requireVariableId(store, setId, oldPath);
          const report = renameVariableWithConsumers(
            doc,
            mutation,
            variableId,
            oldPath,
            newPath,
            opts,
          );
          if (!report.conflict) {
            propagateValueSources(doc, mutation, new Set([oldPath, newPath]));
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
      }) =>
        transact('Edit variable', (store, mutation) => {
          const located = store.getVariableLocation(input.variableId);
          const pathOwner = store.getVariableAtPath(input.setId, input.expectedPath);
          const updateConsumers = input.opts?.updateConsumers ?? true;
          const selectedByPath =
            (pathOwner.kind === 'Found' && pathOwner.variableId === input.variableId) ||
            (pathOwner.kind === 'VariableNameConflict' &&
              pathOwner.conflictingIds.includes(input.variableId));
          if (
            located.kind !== 'Found' ||
            located.location.setId !== input.setId ||
            located.location.path !== input.expectedPath ||
            !selectedByPath
          ) {
            throw new VariableEditPreconditionError();
          }
          if (updateConsumers && pathOwner.kind === 'VariableNameConflict') {
            return renameVariableWithConsumers(
              doc,
              mutation,
              input.variableId,
              input.expectedPath,
              input.newPath,
              { updateConsumers: true },
            );
          }
          if (input.expectedPath !== input.newPath) {
            const report = renameVariableWithConsumers(
              doc,
              mutation,
              input.variableId,
              input.expectedPath,
              input.newPath,
              { updateConsumers },
            );
            if (report.conflict) {
              return report;
            }
          }
          assertMutationSucceeded(
            store.setVariable(input.setId, input.variableId, {
              ...input.variable,
              id: input.variableId,
              setId: input.setId,
              path: input.newPath,
            }),
          );
          propagateValueSources(
            doc,
            mutation,
            new Set([input.expectedPath, input.newPath]),
          );
          return freezePublicResult({ conflict: false });
        }),

      bulkRenameVariables: (
        setId: string,
        pairs: Array<{ oldPath: string; newPath: string }>,
      ) =>
        transact(`Bulk rename ${pairs.length} variables`, (store, mutation) => {
          const moves = [] as Array<{
            variableId: VariableId;
            expectedPath: string;
            newPath: string;
          }>;
          for (const { oldPath, newPath } of pairs) {
            if (oldPath === newPath) continue;
            const lookup = store.getVariableAtPath(setId, oldPath);
            if (lookup.kind === 'Missing')
              return freezePublicResult({ ok: false as const, reason: 'Missing' as const });
            if (lookup.kind === 'VariableNameConflict') {
              return freezePublicResult({
                ok: false as const,
                reason: 'VariableNameConflict' as const,
                conflictingIds: lookup.conflictingIds,
              });
            }
            moves.push({
              variableId: lookup.variableId,
              expectedPath: oldPath,
              newPath,
            });
          }
          const renamed = renameVariablesWithConsumersBatch(doc, mutation, {
            setId,
            moves,
            updateConsumers: true,
          });
          if (!renamed.ok) return renamed;
          const touched = new Set(
            pairs.flatMap(({ oldPath, newPath }) => [oldPath, newPath]),
          );
          propagateValueSources(doc, mutation, touched);
          return freezePublicResult({
            ok: true as const,
            variablesUpdated: renamed.variablesUpdated,
            nodesUpdated: [...renamed.nodesUpdated],
          });
        }),

      renameVariableGroup: (
        setId: string,
        oldPrefix: string,
        newPrefix: string,
      ): Promise<{ variablesUpdated: string[]; nodesUpdated: string[] }> =>
        transact(`Rename group ${oldPrefix}`, (store, mutation) => {
          const out = {
            variablesUpdated: [] as string[],
            nodesUpdated: [] as string[],
          };
          const variableSet = store.getSet(setId);
          if (!variableSet) return freezePublicResult(out);
          const matching = [...variableSet.variables.values()].flatMap((variable) => {
            const path = variable.path;
            return path === oldPrefix || path.startsWith(oldPrefix + '.')
              ? [{ variableId: variable.id, path }]
              : [];
          });
          const moves = matching.map(({ variableId, path }) => ({
            variableId,
            expectedPath: path,
            newPath: newPrefix + path.slice(oldPrefix.length),
          }));
          const renamed = renameVariablesWithConsumersBatch(doc, mutation, {
            setId,
            moves,
            updateConsumers: true,
          });
          if (!renamed.ok) throw new VariableBatchRenameError(renamed);
          out.variablesUpdated.push(...renamed.variablesUpdated);
          out.nodesUpdated.push(...renamed.nodesUpdated);
          const touched = new Set<string>();
          for (const { path: oldPath } of matching) {
            const newPath = newPrefix + oldPath.slice(oldPrefix.length);
            touched.add(oldPath);
            touched.add(newPath);
          }
          propagateValueSources(doc, mutation, touched);
          return freezePublicResult(out);
        }),

      /**
       * Copy ONE Token beside itself, using the same `-copy` path allocation
       * as the group duplicate so both read identically in the tree.
       */
      duplicateVariable: (setId: string, path: string) =>
        transact(`Duplicate ${path}`, (store) => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const variableId = requireVariableId(store, setId, path);
          const { prefix } = allocateDuplicateGroupPrefix(
            [...variableSet.variables.values()].map(
              (variable) => variable.path ?? variable.name,
            ),
            path,
          );
          const duplicated = store.duplicateVariablesBatch([
            { variableId, destination: { setId, path: prefix } },
          ]);
          if (!duplicated.ok) throw new VariableBatchDuplicateError(duplicated);
          return duplicated;
        }),

      /**
       * Move a Token to another Set at the SAME path. References are by path,
       * so nothing is rewritten — but the cascade owner may change, so every
       * consumer of the path is re-evaluated in the same atomic action.
       */
      moveVariableToSet: (fromSetId: string, path: string, toSetId: string) => {
        // Moving a Token to the Set it is already in is nothing at all, so the
        // labeled action is never opened rather than opened and left empty.
        if (fromSetId === toSetId) {
          return Promise.resolve(freezePublicResult({ ok: true as const }));
        }
        return transact(`Move ${path}`, (store, mutation) => {
          const variableId = requireVariableId(store, fromSetId, path);
          const moved = store.moveVariable({
            variableId,
            expectedSource: { setId: fromSetId, path },
            destination: { setId: toSetId, path },
          });
          if (!moved.ok) throw new VariableMoveError(moved);
          propagateValueSources(doc, mutation, new Set([path]));
          return freezePublicResult({ ok: true as const });
        });
      },

      duplicateVariableGroup: (setId: string, prefix: string) =>
        transact(`Duplicate group ${prefix}`, (store) => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const paths: string[] = [];
          const matching = [...variableSet.variables.values()].flatMap((variable) => {
            const path = variable.path ?? variable.name;
            paths.push(path);
            return path === prefix || path.startsWith(prefix + '.') ? [{ variable, path }] : [];
          });
          const { prefix: newPrefix } = allocateDuplicateGroupPrefix(paths, prefix);
          const inputs = matching.map(({ variable, path: oldPath }) => {
            return {
              variableId: variable.id,
              destination: {
                setId,
                path: newPrefix + oldPath.slice(prefix.length),
              },
            };
          });
          const duplicated = store.duplicateVariablesBatch(inputs);
          if (!duplicated.ok) throw new VariableBatchDuplicateError(duplicated);
          return duplicated;
        }),

      deleteVariableGroup: (setId: string, prefix: string) =>
        transact(`Delete group ${prefix}`, (store, mutation) => {
          const variableSet = store.getSet(setId);
          if (!variableSet) return;
          const matching = [...variableSet.variables.values()].flatMap((variable) => {
            const path = variable.path ?? variable.name;
            return path === prefix || path.startsWith(prefix + '.') ? [{ variable, path }] : [];
          });
          const removed = store.removeVariablesBatch(
            matching.map(({ variable, path }) => {
              return {
                variableId: variable.id,
                expectedLocation: { setId, path },
              };
            }),
          );
          if (!removed.ok) throw new VariableBatchRemoveError(removed);
          propagateValueSources(
            doc,
            mutation,
            new Set(matching.map(({ path }) => path)),
          );
        }),

      createThemeGroup: (group: Omit<ThemeGroup, 'themeIds'>) =>
        transact('Create theme group', (_store, mutation) =>
          assertThemeMutationSucceeded(createWorkspaceThemeGroup(mutation, group)),
        ),
      renameThemeGroup: (groupId: string, name: string) =>
        transact('Rename theme group', (_store, mutation) =>
          assertThemeMutationSucceeded(renameWorkspaceThemeGroup(mutation, groupId, name)),
        ),
      createTheme: (theme: Theme) =>
        transact('Create theme', (_store, mutation) =>
          assertThemeMutationSucceeded(createWorkspaceTheme(mutation, theme)),
        ),
      editTheme: (themeId: string, partial: Partial<Pick<Theme, 'name' | 'sets'>>) =>
        transact('Edit theme', (_store, mutation) =>
          assertThemeMutationSucceeded(editWorkspaceTheme(doc, mutation, themeId, partial)),
        ),
      deleteTheme: (themeId: string) =>
        transact('Delete theme', (_store, mutation) =>
          assertThemeMutationSucceeded(deleteWorkspaceTheme(doc, mutation, themeId)),
        ),
      deleteThemeGroup: (groupId: string) =>
        transact('Delete theme group', (_store, mutation) =>
          assertThemeMutationSucceeded(deleteWorkspaceThemeGroup(doc, mutation, groupId)),
        ),

      selectTheme,
      unselectTheme,

      setBaseFontSize: (value: number) =>
        transact('Change base font size', (store, mutation) => {
          store.setBaseFontSize(value);
          propagateAllValueSources(doc, mutation);
        }),
    };
  }, [doc]);
}

/** Narrows to the success arm, so a command that answers with data is usable. */
function assertThemeMutationSucceeded<T extends { readonly ok: boolean }>(
  result: T,
): Extract<T, { readonly ok: true }> {
  if (!result.ok) throw new Error(`Theme mutation failed: ${JSON.stringify(result)}`);
  return result as Extract<T, { readonly ok: true }>;
}

function findVariableId(store: VariableStore, setId: string, path: string): VariableId | null {
  const result = store.getVariableAtPath(setId, path);
  if (result.kind === 'Missing') return null;
  if (result.kind === 'VariableNameConflict') {
    throw new VariablePathLookupError(result);
  }
  return result.variableId;
}

function requireVariableId(store: VariableStore, setId: string, path: string): VariableId {
  const result = store.getVariableAtPath(setId, path);
  if (result.kind !== 'Found') throw new VariablePathLookupError(result);
  return result.variableId;
}

function assertMutationSucceeded(result: VariableMutationResult): void {
  if (result.ok) return;
  throw new VariableMutationError(result);
}

function assertVariableRemovalSucceeded(result: VariableRemoveResult): void {
  switch (result.kind) {
    case 'Found':
      return;
    case 'Missing':
    case 'VariableLocationConflict':
      throw new VariableRemovalError(result);
    default:
      assertNever(result);
  }
}

type VariableMutationResult =
  | VariableSetCreateResult
  | VariableSetReorderResult
  | VariableSetUpdateResult
  | VariableWriteResult
  | VariableModeCreateResult
  | VariableModeUpdateResult
  | VariableCollectionCreateResult
  | VariableCollectionUpdateResult;

type VariableMutationFailure = Extract<VariableMutationResult, { readonly ok: false }>;
type VariableRemovalFailure = Exclude<VariableRemoveResult, { readonly kind: 'Found' }>;

class VariableMutationError extends Error {
  readonly code = 'VariableMutationFailed' as const;
  readonly failure: VariableMutationFailure;

  constructor(failure: VariableMutationFailure) {
    super(formatVariableMutationFailure(failure), { cause: failure });
    this.name = 'VariableMutationError';
    this.failure = failure;
  }
}

class VariableRemovalError extends Error {
  readonly code = 'VariableRemovalFailed' as const;
  readonly failure: VariableRemovalFailure;

  constructor(failure: VariableRemovalFailure) {
    super(formatVariableRemovalFailure(failure), { cause: failure });
    this.name = 'VariableRemovalError';
    this.failure = failure;
  }
}

class VariableMoveError extends Error {
  readonly code = 'VariableMoveFailed' as const;
  readonly failure: Extract<VariableMoveResult, { readonly ok: false }>;

  constructor(failure: Extract<VariableMoveResult, { readonly ok: false }>) {
    super(`Move failed: ${failure.reason}`, { cause: failure });
    this.name = 'VariableMoveError';
    this.failure = failure;
  }
}

class VariablePathLookupError extends Error {
  readonly code = 'VariablePathLookupFailed' as const;
  readonly failure: Exclude<VariablePathResult, { readonly kind: 'Found' }>;

  constructor(failure: Exclude<VariablePathResult, { readonly kind: 'Found' }>) {
    super(
      failure.kind === 'VariableNameConflict'
        ? `${failure.kind}: ${failure.conflictingIds.join(', ')}`
        : `${failure.kind}: ${failure.setId}/${failure.path}`,
      { cause: failure },
    );
    this.name = 'VariablePathLookupError';
    this.failure = failure;
  }
}

function formatVariableMutationFailure(failure: VariableMutationFailure): string {
  switch (failure.reason) {
    case 'VariableNameConflict':
    case 'VariableSetNameConflict':
    case 'VariableCollectionNameConflict':
    case 'VariableModeNameConflict':
      return `${failure.reason}: ${failure.conflictingIds.join(', ')}`;
    case 'InvalidName':
      return `${failure.reason}: ${failure.validationError}`;
    case 'Missing':
    case 'VariableLocationConflict':
    case 'StaleSource':
    case 'DestinationMissing':
      return failure.reason;
    case 'DuplicateSet':
    case 'MissingSet':
    case 'UnknownSet':
      return `${failure.reason}: ${failure.setIds.join(', ')}`;
    default:
      return assertNever(failure);
  }
}

function formatVariableRemovalFailure(failure: VariableRemovalFailure): string {
  switch (failure.kind) {
    case 'Missing':
      return `${failure.kind}: ${failure.variableId}`;
    case 'VariableLocationConflict':
      return `${failure.kind}: ${failure.variableId}`;
    default:
      return assertNever(failure);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled variable failure: ${JSON.stringify(value)}`);
}

// ---------------------------------------------------------------------------
// Snapshot helper — re-read the store each time the version bumps.
// ---------------------------------------------------------------------------

function useVariableSnapshot<T>(selector: (store: VariableStore, doc: WorkspaceDoc) => T): T {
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

const selectSets = (store: VariableStore) => store.getSets();
export function useVariableSets(): ReadonlyMap<string, MaterializedVariableSet> {
  return useVariableSnapshot(selectSets);
}

export function useOrderedSets(): readonly MaterializedVariableSet[] {
  const setOrder = useSetOrder();
  const sets = useVariableSets();
  return useMemo(
    () => setOrder.map((id) => sets.get(id)).filter((s): s is MaterializedVariableSet => !!s),
    [setOrder, sets],
  );
}

export function useVariableSet(setId: string): MaterializedVariableSet | undefined {
  const selector = useCallback((store: VariableStore) => store.getSet(setId), [setId]);
  return useVariableSnapshot(selector);
}

export type VariableAtPathLookup =
  | Extract<VariablePathResult, { readonly kind: 'Missing' | 'VariableNameConflict' }>
  | (Extract<VariablePathResult, { readonly kind: 'Found' }> & {
      readonly variable: Variable;
    });

/** Canonical reactive visible-path lookup; never selects by object iteration order. */
export function useVariableAtPath(setId: string, path: string | null): VariableAtPathLookup {
  const selector = useCallback(
    (store: VariableStore): VariableAtPathLookup => {
      if (path === null) return freezePublicResult({ kind: 'Missing', setId, path: '' });
      const located = store.getVariableAtPath(setId, path);
      if (located.kind !== 'Found') return located;
      const variable = store.getVariable(located.variableId);
      return variable
        ? freezePublicResult({ ...located, variable })
        : freezePublicResult({ kind: 'Missing', setId, path });
    },
    [path, setId],
  );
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
  const selector = useCallback(
    (store: VariableStore): VariableByIdLookup => {
      if (variableId === null) return freezePublicResult({ kind: 'Missing', variableId });
      const located = store.getVariableLocation(variableId);
      if (located.kind !== 'Found') return located;
      const variable = store.getVariable(variableId);
      return variable
        ? freezePublicResult({ ...located, variable })
        : freezePublicResult({
            kind: 'VariableLocationConflict',
            variableId,
            locations: [located.location],
          });
    },
    [variableId],
  );
  return useVariableSnapshot(selector);
}

const selectModes = (store: VariableStore) => store.getVariableModes();
export function useVariableModes(): ReadonlyMap<string, VariableMode> {
  return useVariableSnapshot(selectModes);
}

const selectCollections = (store: VariableStore) => store.getVariableCollections();
export function useVariableCollections(): ReadonlyMap<string, VariableCollection> {
  return useVariableSnapshot(selectCollections);
}

const selectActiveModes = (store: VariableStore) => store.getActiveVariableModes();
export function useActiveVariableModes(): ReadonlyMap<string, string> {
  return useVariableSnapshot(selectActiveModes);
}

/**
 * Canonical Theme reads.
 *
 * The Theme model is owned by the workspace document's `ThemeStore`; these
 * hooks are the only way product components reach it, so no component imports
 * a store. They ride the variable-store version counter because every Theme
 * write lands in those same Yjs records.
 */
const selectThemes = (_store: VariableStore, doc: WorkspaceDoc) =>
  doc.themeStore.getThemes();
export function useThemes(): ReadonlyMap<string, Theme> {
  return useVariableSnapshot(selectThemes);
}

const selectThemeGroups = (_store: VariableStore, doc: WorkspaceDoc) =>
  doc.themeStore.getGroups();
export function useThemeGroups(): ReadonlyMap<string, ThemeGroup> {
  return useVariableSnapshot(selectThemeGroups);
}

const selectActiveThemes = (_store: VariableStore, doc: WorkspaceDoc) =>
  doc.themeStore.getActiveThemes();
/** One active Theme per Theme Group; groups with no selection are absent. */
export function useActiveThemes(): ReadonlyMap<string, string> {
  return useVariableSnapshot(selectActiveThemes);
}

const selectSetOrder = (store: VariableStore) => [...store.getSetOrder()];
export function useSetOrder(): readonly string[] {
  return useVariableSnapshot(selectSetOrder);
}

const selectSetStatuses = (store: VariableStore) => {
  const statuses = new Map<string, SetStatus>();
  for (const setId of store.getSetOrder()) {
    statuses.set(setId, store.getTokenSetStatus(setId));
  }
  return statuses;
};
export function useSetStatuses(): ReadonlyMap<string, SetStatus> {
  return useVariableSnapshot(selectSetStatuses);
}

/**
 * Effective Token definitions available to aliases/autocomplete. Each path
 * appears exactly once, owned by the winning enabled or Reference-only Set in
 * the canonical global cascade.
 */
export function useParticipatingVariableSets(): ReadonlyMap<
  string,
  MaterializedVariableSet
> {
  return useVariableSnapshot(selectParticipatingVariableSets);
}

function selectParticipatingVariableSets(
  store: VariableStore,
): ReadonlyMap<string, MaterializedVariableSet> {
  const groups = new Map<
    string,
    { readonly name: string; readonly variables: Map<VariableId, MaterializedVariable> }
  >();
  const sets = store.getSets();
  for (const setId of store.getSetOrder()) {
    const set = sets.get(setId);
    if (set) groups.set(setId, { name: set.name, variables: new Map() });
  }
  for (const variable of store.getFlatContext().values()) {
    if (
      variable.id === undefined ||
      variable.setId === undefined ||
      variable.path === undefined
    ) {
      continue;
    }
    groups.get(variable.setId)?.variables.set(variable.id, {
      ...variable,
      id: variable.id,
      setId: variable.setId,
      path: variable.path,
    });
  }
  return new Map(
    [...groups]
      .filter(([, group]) => group.variables.size > 0)
      .map(([setId, group]) => [
        setId,
        { id: setId, name: group.name, variables: group.variables },
      ]),
  );
}

/** Effective paths exposed by enabled Sets to direct Property pickers. */
export function useEnabledVariablePaths(): ReadonlySet<string> {
  return useVariableSnapshot((store) => store.getEnabledPaths());
}

export function useNodeHasUnresolvedBinding(path: string | undefined): boolean {
  const selector = useCallback(
    (store: VariableStore) => (path ? !store.getEnabledPaths().has(path) : false),
    [path],
  );
  return useVariableSnapshot(selector);
}
