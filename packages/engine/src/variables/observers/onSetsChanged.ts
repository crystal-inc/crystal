/**
 * The `sets` observer for `VariableStore` — the worst-coupled of the five. Walks
 * one `observeDeep` batch over `ySets` (set add/remove/reorder, set-field edits,
 * and per-variable edits at every path depth), reconciles the per-set shadow +
 * snapshots + the ownership/dependency indexes, refreshes (or invalidates) the
 * resolution caches, and finally emits one accumulated change through the
 * facade's `bumpAndNotify`. Moved WHOLE from the facade — logic unchanged; only
 * facade-state access is routed through `internals`.
 */

import * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type { MaterializedVariable, VariableId } from '../types';
import { SET_VARIABLES, SYS_INDEX, SYS_NAME } from '../keys';
import { assertValidEntityName } from '../validation';
import { decodePersistedVariableRecord } from '../persistedVariable';
import type { SetOwnershipChange } from '../NameOwnershipIndex';
import type { MutableVariableRecordChange } from '../storeChanges';
import { materializeVariableSet, ownershipSource, rebuildSetState } from '../variableSetState';
import type { VariableStoreInternals } from '../variableStoreInternals';

export function onSetsChanged(
  internals: VariableStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const ownershipChanges: SetOwnershipChange[] = [];
  const changedSetSnapshots = new Set<string>();
  const changedSetIds = new Set<string>();
  const flatPathsChanged = new Set<string>();
  const variableChanges: MutableVariableRecordChange[] = [];
  let invalidateAllFlatCaches = false;
  let resolutionContextChanged = false;
  let shadowVariablesDecoded = 0;
  const recordVariableChange = (
    variableId: VariableId,
    previous: MaterializedVariable | undefined,
    current: MaterializedVariable | undefined,
  ): void => {
    if (previous) internals.dependencyIndex.remove(previous);
    if (current) {
      internals.dependencyIndex.upsert(internals.previewStore.getEffective(current));
    }
    variableChanges.push({
      variableId,
      hadPrevious: previous !== undefined,
      ...(previous?.setId === undefined ? {} : { previousSetId: previous.setId }),
      ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
      hasCurrent: current !== undefined,
      ...(current?.setId === undefined ? {} : { setId: current.setId }),
      ...(current?.path === undefined ? {} : { path: current.path }),
    });
  };
  for (const event of events) {
    if (event.target === internals.ySets) {
      invalidateAllFlatCaches = true;
      resolutionContextChanged = true;
      for (const [key, change] of event.changes.keys) {
        const previous = internals.setStates.get(key);
        changedSetIds.add(key);
        if (previous) ownershipChanges.push({ kind: 'remove', setId: key });
        if (change.action === 'delete') {
          if (previous) {
            for (const [variableId, variable] of previous.variables) {
              flatPathsChanged.add(variable.path);
              recordVariableChange(variableId, variable, undefined);
            }
          }
          internals.setStates.delete(key);
          internals.setSetSnapshots(internals.getSetSnapshots().without(key));
          continue;
        }
        const ySet = internals.ySets.get(key);
        if (!ySet) continue;
        const next = rebuildSetState(ySet, key);
        shadowVariablesDecoded += next.variables.size;
        internals.setStates.set(key, next);
        changedSetSnapshots.add(key);
        const variableIds = new Set<VariableId>([
          ...(previous?.variables.keys() ?? []),
          ...next.variables.keys(),
        ]);
        for (const variableId of variableIds) {
          const before = previous?.variables.get(variableId);
          const after = next.variables.get(variableId);
          if (before?.path !== undefined) flatPathsChanged.add(before.path);
          if (after?.path !== undefined) flatPathsChanged.add(after.path);
          recordVariableChange(variableId, before, after);
        }
        ownershipChanges.push({
          kind: 'add',
          setId: key,
          ...ownershipSource(next),
        });
      }
      continue;
    }

    const setId = String(event.path[0]);
    const state = internals.setStates.get(setId);
    const ySet = internals.ySets.get(setId);
    if (!state || !ySet) continue;
    changedSetIds.add(setId);

    if (event.path.length === 1) {
      for (const key of event.changes.keys.keys()) {
        if (key === SYS_NAME) {
          const name = ySet.get(SYS_NAME);
          assertValidEntityName(name, 'sets.name');
          if (name !== state.name) {
            state.name = name;
            state.snapshot = null;
            changedSetSnapshots.add(setId);
            ownershipChanges.push({ kind: 'name', setId, name });
          }
        } else if (key === SYS_INDEX) {
          invalidateAllFlatCaches = true;
          resolutionContextChanged = true;
        } else if (key === SET_VARIABLES) {
          invalidateAllFlatCaches = true;
          resolutionContextChanged = true;
          ownershipChanges.push({ kind: 'remove', setId });
          const previousVariables = state.variables;
          const next = rebuildSetState(ySet, setId);
          shadowVariablesDecoded += next.variables.size;
          internals.setStates.set(setId, next);
          changedSetSnapshots.add(setId);
          const variableIds = new Set<VariableId>([
            ...previousVariables.keys(),
            ...next.variables.keys(),
          ]);
          for (const variableId of variableIds) {
            const before = previousVariables.get(variableId);
            const after = next.variables.get(variableId);
            if (before?.path !== undefined) flatPathsChanged.add(before.path);
            if (after?.path !== undefined) flatPathsChanged.add(after.path);
            recordVariableChange(variableId, before, after);
          }
          ownershipChanges.push({
            kind: 'add',
            setId,
            ...ownershipSource(next),
          });
        }
      }
      continue;
    }

    if (String(event.path[1]) !== SET_VARIABLES) continue;
    const yVariables = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
    if (!yVariables) continue;

    if (event.path.length === 2) {
      for (const [rawVariableId, change] of event.changes.keys) {
        const variableId = rawVariableId as VariableId;
        for (const location of internals.ownershipIndex.getLocations(variableId)) {
          flatPathsChanged.add(location.path);
        }
        const previous = state.variables.get(variableId);
        if (change.action === 'delete') {
          if (!previous?.path) continue;
          state.variables = state.variables.without(variableId);
          flatPathsChanged.add(previous.path);
          state.snapshot = null;
          changedSetSnapshots.add(setId);
          ownershipChanges.push({
            kind: 'variable',
            setId,
            variableId,
            previousPath: previous.path,
          });
          recordVariableChange(variableId, previous, undefined);
          continue;
        }
        const yVariable = yVariables.get(variableId);
        if (!yVariable) continue;
        const variable = deepFreeze(
          decodePersistedVariableRecord(yVariable, {
            setId,
            variableId,
          }),
        ) as MaterializedVariable;
        shadowVariablesDecoded += 1;
        state.variables = state.variables.withEntry(variableId, variable);
        if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
        if (variable.path !== undefined) flatPathsChanged.add(variable.path);
        state.snapshot = null;
        changedSetSnapshots.add(setId);
        if (previous?.path !== variable.path) {
          ownershipChanges.push({
            kind: 'variable',
            setId,
            variableId,
            ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
            ...(variable.path === undefined ? {} : { path: variable.path }),
          });
        }
        recordVariableChange(variableId, previous, variable);
      }
      continue;
    }

    const variableId = String(event.path[2]) as VariableId;
    for (const location of internals.ownershipIndex.getLocations(variableId)) {
      flatPathsChanged.add(location.path);
    }
    const yVariable = yVariables.get(variableId);
    if (!yVariable) continue;
    const previous = state.variables.get(variableId);
    const variable = deepFreeze(
      decodePersistedVariableRecord(yVariable, {
        setId,
        variableId,
      }),
    ) as MaterializedVariable;
    shadowVariablesDecoded += 1;
    state.variables = state.variables.withEntry(variableId, variable);
    if (previous?.path !== undefined) flatPathsChanged.add(previous.path);
    if (variable.path !== undefined) flatPathsChanged.add(variable.path);
    state.snapshot = null;
    changedSetSnapshots.add(setId);
    if (previous?.path !== variable.path) {
      ownershipChanges.push({
        kind: 'variable',
        setId,
        variableId,
        ...(previous?.path === undefined ? {} : { previousPath: previous.path }),
        ...(variable.path === undefined ? {} : { path: variable.path }),
      });
    }
    recordVariableChange(variableId, previous, variable);
  }

  const ownershipStats =
    ownershipChanges.length > 0
      ? internals.ownershipIndex.applySetChanges(ownershipChanges)
      : {
          variablesVisited: 0,
          pathBucketsVisited: 0,
          entityNameBucketsVisited: 0,
          conflictBucketsVisited: 0,
        };
  for (const setId of changedSetSnapshots) {
    const state = internals.setStates.get(setId);
    if (state)
      internals.setSetSnapshots(
        internals.getSetSnapshots().withEntry(setId, materializeVariableSet(state)),
      );
  }
  const flatVariablesVisited = invalidateAllFlatCaches
    ? (internals.resolutionCache.invalidate(), 0)
    : internals.resolutionCache.refreshCachedPaths(flatPathsChanged);
  internals.onVariableStoreWork?.({
    shadowVariablesDecoded,
    ownershipVariablesChanged: ownershipStats.variablesVisited,
    pathBucketsVisited: ownershipStats.pathBucketsVisited,
    entityNameBucketsVisited: ownershipStats.entityNameBucketsVisited,
    conflictBucketsVisited: ownershipStats.conflictBucketsVisited,
    flatVariablesVisited,
  });
  // `observeDeep` fires for both set-level changes (add/remove, sys:index)
  // and variable-level changes. Invalidate set-order + caches on every tick.
  internals.clearSetOrderCache();
  internals.bumpAndNotify({
    variableChanges,
    changedPaths: flatPathsChanged,
    changedSetIds,
    resolutionContextChanged,
    origins: events.map((event) => event.transaction.origin),
  });
}
