/**
 * Store-wide ops for `VariableStore`. `commitImportPlan` applies a
 * fully-preflighted import graph in ONE non-branching Yjs transaction (append
 * mode) or atomically replaces every variable domain (replace mode);
 * `setBaseFontSize` updates the resolver's base font size. Both back facade
 * delegators. Moved from the facade unchanged; facade state routes through
 * `internals`.
 */

import * as Y from 'yjs';
import {
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
} from '../validation';
import type { VariableId, VariableImportPlan } from '../types';
import { VariableSetPreparationError } from '../types';
import { indexAfter } from '../../crdt/FractionalIndex';
import { SET_VARIABLES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from '../keys';
import {
  buildCollectionYMap,
  buildModeYMap,
  buildVariableYMap,
  syncStringMap,
  writeSetStatuses,
} from '../setState';
import { preparePersistedVariableRecord } from '../persistedVariable';
import { prepareVariableCollection, prepareVariableMode } from '../preparedEntities';
import { transact } from '../../crdt/transact';
import type { VariableStoreInternals } from '../variableStoreInternals';
import { lastSetIndex } from './setOps';

export function setBaseFontSize(internals: VariableStoreInternals, v: number): void {
  if (!Number.isFinite(v) || v <= 0) return;
  if (internals.getBaseFontSizeValue() === v) return;
  internals.setBaseFontSizeValue(v);
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    baseFontSizeChanged: true,
    resolutionContextChanged: true,
    origins: [internals.origin],
  });
}

export function commitImportPlan(
  internals: VariableStoreInternals,
  plan: VariableImportPlan,
  replaceExisting: boolean,
): void {
  const preparedModes = plan.modes.map((mode) => prepareVariableMode(mode));
  const preparedCollections = plan.collections.map((collection) =>
    prepareVariableCollection(collection),
  );
  for (const set of plan.sets) {
    assertValidIdentityString(set.id, 'sets.id');
    for (const [rawVariableId, variable] of Object.entries(set.variables)) {
      assertValidIdentityString(rawVariableId, 'variable.recordId');
      assertMatchingIdentityString(variable.id, rawVariableId, 'variable.id');
      assertOptionalMatchingIdentityString(variable.setId, set.id, 'variable.setId');
    }
  }
  for (const [collectionId, modeId] of plan.activeModes) {
    assertValidIdentityString(collectionId, 'activeModes.collection');
    assertValidIdentityString(modeId, 'activeModes.mode');
  }
  for (const setId of plan.setStatuses.keys()) {
    assertValidIdentityString(setId, 'setStatuses.setId');
  }
  const setRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  let previousSetIndex = replaceExisting ? null : lastSetIndex(internals.ySets);
  for (const set of plan.sets) {
    if (!replaceExisting && internals.ySets.has(set.id)) continue;
    const ySet = new Y.Map<unknown>();
    ySet.set(SYS_ID, set.id);
    ySet.set(SYS_NAME, set.name);
    ySet.set(SYS_VERSION, 1);
    const nextIndex = indexAfter(previousSetIndex);
    previousSetIndex = nextIndex;
    ySet.set(SYS_INDEX, nextIndex);
    const yVariables = new Y.Map<Y.Map<unknown>>();
    for (const [rawVariableId, variable] of Object.entries(set.variables)) {
      const variableId = rawVariableId as VariableId;
      if (variable.path === undefined) {
        throw new VariableSetPreparationError({
          reason: 'PreparedImportVariableInvalid',
          setId: set.id,
          variableId: rawVariableId,
        });
      }
      const prepared = preparePersistedVariableRecord(
        {
          ...variable,
          id: variableId,
          path: variable.path,
        },
        set.id,
      );
      yVariables.set(variableId, buildVariableYMap(prepared));
    }
    ySet.set(SET_VARIABLES, yVariables);
    setRecords.push([set.id, ySet]);
  }

  const modeRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  for (const mode of preparedModes) {
    if (!replaceExisting && internals.yModes.has(mode.id)) continue;
    modeRecords.push([mode.id, buildModeYMap(mode)]);
  }

  const collectionRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  for (const collection of preparedCollections) {
    if (!replaceExisting && internals.yCollections.has(collection.id)) continue;
    collectionRecords.push([collection.id, buildCollectionYMap(collection)]);
  }

  const baseFontSizeChanged = internals.getBaseFontSizeValue() !== plan.baseFontSize;

  internals.batchNotifications(() => {
    transact(internals.ydoc, internals.origin, () => {
      internals.setBaseFontSizeValue(plan.baseFontSize);
      if (replaceExisting) {
        internals.ySets.clear();
        internals.yModes.clear();
        internals.yCollections.clear();
        internals.yActiveModes.clear();
        internals.ySetStatuses.clear();
      }
      for (const [id, ySet] of setRecords) internals.ySets.set(id, ySet);
      for (const [id, yMode] of modeRecords) internals.yModes.set(id, yMode);
      for (const [id, yCollection] of collectionRecords)
        internals.yCollections.set(id, yCollection);
      syncStringMap(internals.yActiveModes, plan.activeModes);
      writeSetStatuses(internals.ySetStatuses, plan.setStatuses);
    });

    if (baseFontSizeChanged) {
      internals.resolutionCache.invalidate();
      internals.bumpAndNotify({
        baseFontSizeChanged: true,
        resolutionContextChanged: true,
        origins: [internals.origin],
      });
    }
  });
}
