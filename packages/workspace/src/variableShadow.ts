/**
 * Y.Map → POJO rebuild for variable sets / modes / collections.
 *
 * Sets hold a nested `variables: Y.Map<dotPath, Y.Map>`; each variable is
 * stored with plain JSON fields. Mode and collection records are flat.
 */

import type * as Y from 'yjs';
import type {
  Variable,
  VariableCollection,
  VariableMode,
  VariableSet,
  VariableType,
  ModeSetConfig,
} from '@repo/engine/variables';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  VAR_DESCRIPTION,
  VAR_SCOPES,
  VAR_TYPE,
  VAR_VALUE,
} from './variableKeys';

export function rebuildSetShadow(ySet: Y.Map<unknown>): VariableSet {
  const ySetVars = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
  const variables: Record<string, Variable> = {};
  if (ySetVars) {
    ySetVars.forEach((yVar, path) => {
      variables[path] = rebuildVariable(yVar, path);
    });
  }
  return {
    id: ySet.get(SYS_ID) as string,
    name: (ySet.get(SYS_NAME) as string | undefined) ?? '',
    variables,
  };
}

export function rebuildVariable(yVar: Y.Map<unknown>, path: string = ''): Variable {
  const dotIdx = path.lastIndexOf('.');
  const name = dotIdx >= 0 ? path.slice(dotIdx + 1) : path;
  return {
    name,
    type: yVar.get(VAR_TYPE) as VariableType,
    description: yVar.get(VAR_DESCRIPTION) as string | undefined,
    scopes: yVar.get(VAR_SCOPES) as string[] | undefined,
    value: yVar.get(VAR_VALUE) as Variable['value'],
  };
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

/** Order sets by `sys:index` fractional string (stable id tie-break). */
export function compareBySysIndex(
  a: { yMap: Y.Map<unknown>; id: string },
  b: { yMap: Y.Map<unknown>; id: string },
): number {
  const ai = (a.yMap.get(SYS_INDEX) as string | undefined) ?? '';
  const bi = (b.yMap.get(SYS_INDEX) as string | undefined) ?? '';
  if (ai < bi) return -1;
  if (ai > bi) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
