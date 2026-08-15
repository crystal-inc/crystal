/**
 * Y.Map → POJO rebuild for variable sets / modes / collections.
 *
 * Sets hold a nested `variables: Y.Map<variableId, Y.Map>`; each variable is
 * stored with its path and plain JSON fields. Mode and collection records are flat.
 */

import type * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  VariableCollection,
  VariableId,
  MaterializedVariable,
  MaterializedVariableSet,
  VariableMode,
  ModeSetConfig,
} from './types';
import { persistentOrderedMapFrom } from '../collections/PersistentOrderedMap';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_NAME,
} from './keys';
import { decodePersistedVariableRecord } from './persistedVariable';
import { prepareVariableCollection, prepareVariableMode } from './preparedEntities';
import {
  assertMatchingIdentityString,
  assertValidEntityName,
  assertValidSetName,
  assertValidIdentityString,
} from './validation';

export function rebuildSetShadow(
  ySet: Y.Map<unknown>,
  expectedId?: string,
): MaterializedVariableSet {
  const embeddedId = ySet.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(embeddedId, 'sets.id');
  else assertMatchingIdentityString(embeddedId, expectedId, 'sets.id');
  const setId = embeddedId;
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const ySetVars = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  const variables: Array<readonly [VariableId, ReturnType<typeof rebuildVariable>]> = [];
  if (ySetVars) {
    ySetVars.forEach((yVar, variableId) => {
      variables.push([variableId as VariableId, rebuildVariable(yVar, variableId, setId)]);
    });
  }
  return deepFreeze({
    id: setId,
    name,
    variables: persistentOrderedMapFrom(variables),
  });
}

function rebuildVariable(
  yVar: Y.Map<unknown>,
  variableId: string,
  setId: string,
): MaterializedVariable {
  return deepFreeze(
    decodePersistedVariableRecord(yVar, { setId, variableId }),
  ) as MaterializedVariable;
}

export function rebuildModeShadow(yMode: Y.Map<unknown>, expectedId?: string): VariableMode {
  const id = yMode.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'modes.id');
  else assertMatchingIdentityString(id, expectedId, 'modes.id');
  const name = yMode.get(SYS_NAME);
  const group = yMode.get(MODE_GROUP);
  assertValidEntityName(name, 'modes.name');
  assertValidEntityName(group, 'modes.group');
  return prepareVariableMode({
    id,
    name,
    group,
    selectedSets: structuredClone(
      yMode.get(MODE_SELECTED_SETS) === undefined
        ? []
        : (yMode.get(MODE_SELECTED_SETS) as ModeSetConfig[]),
    ),
  });
}

export function rebuildCollectionShadow(
  yColl: Y.Map<unknown>,
  expectedId?: string,
): VariableCollection {
  const id = yColl.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'collections.id');
  else assertMatchingIdentityString(id, expectedId, 'collections.id');
  const name = yColl.get(SYS_NAME);
  assertValidEntityName(name, 'collections.name');
  return prepareVariableCollection({
    id,
    name,
    modeIds: (yColl.get(COLLECTION_MODE_IDS) === undefined
      ? []
      : yColl.get(COLLECTION_MODE_IDS)) as string[],
  });
}
