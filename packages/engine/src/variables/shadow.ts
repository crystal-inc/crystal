/**
 * Y.Map → POJO rebuild for variable sets / modes / collections.
 *
 * Sets hold a nested `variables: Y.Map<variableId, Y.Map>`; each variable is
 * stored with its path and plain JSON fields. Mode and collection records are flat.
 */

import type * as Y from 'yjs';
import type {
  Variable,
  VariableCollection,
  VariableMode,
  VariableSet,
  ModeSetConfig,
} from './types';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_NAME,
} from './keys';
import { decodePersistedVariableRecord } from './persistedVariable';

export function rebuildSetShadow(ySet: Y.Map<unknown>): VariableSet {
  const ySetVars = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  const variables: Record<string, Variable> = Object.create(null);
  if (ySetVars) {
    const setId = ySet.get(SYS_ID) as string;
    ySetVars.forEach((yVar, variableId) => {
      variables[variableId] = rebuildVariable(yVar, variableId, setId);
    });
  }
  return {
    id: ySet.get(SYS_ID) as string,
    name: (ySet.get(SYS_NAME) as string | undefined) ?? '',
    variables,
  };
}

function rebuildVariable(yVar: Y.Map<unknown>, variableId: string, setId: string): Variable {
  return decodePersistedVariableRecord(yVar, { setId, variableId });
}

export function rebuildModeShadow(yMode: Y.Map<unknown>): VariableMode {
  return {
    id: yMode.get(SYS_ID) as string,
    name: (yMode.get(SYS_NAME) as string | undefined) ?? '',
    group: (yMode.get(MODE_GROUP) as string | undefined) ?? '',
    selectedSets: (yMode.get(MODE_SELECTED_SETS) as ModeSetConfig[] | undefined) ?? [],
  };
}

export function rebuildCollectionShadow(yColl: Y.Map<unknown>): VariableCollection {
  return {
    id: yColl.get(SYS_ID) as string,
    name: (yColl.get(SYS_NAME) as string | undefined) ?? '',
    modeIds: (yColl.get(COLLECTION_MODE_IDS) as string[] | undefined) ?? [],
  };
}
