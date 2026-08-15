/**
 * Y.Map → POJO rebuild for variable sets / modes / collections.
 *
 * Token Sets hold a nested `tokens: Y.Map<tokenId, Y.Map>`; each Token is
 * stored with its path and plain JSON fields. Theme records use canonical
 * Theme / Theme Group field names and adapt into runtime types here.
 */

import * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  VariableCollection,
  VariableId,
  MaterializedVariable,
  MaterializedVariableSet,
  VariableMode,
} from './types';
import { persistentOrderedMapFrom } from '../collections/PersistentOrderedMap';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
} from './keys';
import { decodePersistedVariableRecord } from './persistedVariable';
import { decodePersistedSetStatus } from './setState';
import { prepareVariableCollection, prepareVariableMode } from './preparedEntities';
import {
  assertMatchingIdentityString,
  assertExactPersistedRecordKeys,
  assertValidEntityName,
  assertValidSetName,
  assertValidIdentityString,
  VariableDataValidationError,
} from './validation';

const SET_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  SYS_INDEX,
  SET_VARIABLES,
]);
const MODE_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  MODE_GROUP,
  MODE_SELECTED_SETS,
]);
const COLLECTION_RECORD_KEYS = new Set([
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  COLLECTION_MODE_IDS,
]);

export function rebuildSetShadow(
  ySet: Y.Map<unknown>,
  expectedId?: string,
): MaterializedVariableSet {
  assertExactPersistedRecordKeys(
    ySet,
    SET_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, SET_VARIABLES]),
    'tokenSet',
  );
  const embeddedId = ySet.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(embeddedId, 'sets.id');
  else assertMatchingIdentityString(embeddedId, expectedId, 'sets.id');
  const setId = embeddedId;
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const ySetVars = ySet.get(SET_VARIABLES);
  if (!(ySetVars instanceof Y.Map)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'tokenSet.tokens',
      value: String(ySetVars),
    });
  }
  const variables: Array<readonly [VariableId, ReturnType<typeof rebuildVariable>]> = [];
  ySetVars.forEach((yVar, variableId) => {
    variables.push([variableId as VariableId, rebuildVariable(yVar, variableId, setId)]);
  });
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
  assertExactPersistedRecordKeys(
    yMode,
    MODE_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, MODE_GROUP, MODE_SELECTED_SETS]),
    'theme',
  );
  const id = yMode.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'modes.id');
  else assertMatchingIdentityString(id, expectedId, 'modes.id');
  const name = yMode.get(SYS_NAME);
  const group = yMode.get(MODE_GROUP);
  assertValidEntityName(name, 'modes.name');
  assertValidEntityName(group, 'modes.group');
  const rawStatuses = yMode.get(MODE_SELECTED_SETS);
  if (rawStatuses !== undefined && !Array.isArray(rawStatuses)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'theme.tokenSetStatuses',
      value: String(rawStatuses),
    });
  }
  const selectedSets = (rawStatuses ?? []).map((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: String(raw),
      });
    }
    const record = raw as Record<string, unknown>;
    if (
      Object.keys(record).length !== 2 ||
      !Object.prototype.hasOwnProperty.call(record, 'tokenSetId') ||
      !Object.prototype.hasOwnProperty.call(record, 'status')
    ) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: 'unsupported fields',
      });
    }
    const status = decodePersistedSetStatus(record.status);
    if (typeof record.tokenSetId !== 'string' || status === undefined) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.tokenSetStatuses[${index}]`,
        value: String(record.status),
      });
    }
    return { setId: record.tokenSetId, status };
  });
  return prepareVariableMode({
    id,
    name,
    group,
    selectedSets,
  });
}

export function rebuildCollectionShadow(
  yColl: Y.Map<unknown>,
  expectedId?: string,
): VariableCollection {
  assertExactPersistedRecordKeys(
    yColl,
    COLLECTION_RECORD_KEYS,
    new Set([SYS_ID, SYS_NAME, COLLECTION_MODE_IDS]),
    'themeGroup',
  );
  const id = yColl.get(SYS_ID);
  if (expectedId === undefined) assertValidIdentityString(id, 'collections.id');
  else assertMatchingIdentityString(id, expectedId, 'collections.id');
  const name = yColl.get(SYS_NAME);
  assertValidEntityName(name, 'collections.name');
  const modeIds = yColl.get(COLLECTION_MODE_IDS);
  if (!Array.isArray(modeIds)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'themeGroup.themeIds',
      value: String(modeIds),
    });
  }
  return prepareVariableCollection({
    id,
    name,
    modeIds,
  });
}
