/**
 * Per-set shadow state for `VariableStore`: the `VariableSetState` record plus
 * the three pure helpers that rebuild it from a Y.Map, project its ownership
 * source, and materialize its immutable snapshot. Shared by the facade
 * constructor (initial hydration) and the `onSetsChanged` observer (per-tick
 * rebuild) so the shadow shape lives in ONE place.
 */

import * as Y from 'yjs';
import { deepFreeze } from '@repo/shared';
import type {
  MaterializedVariable,
  MaterializedVariableSet,
  VariableId,
} from './types';
import {
  assertExactPersistedRecordKeys,
  assertMatchingIdentityString,
  assertValidSetName,
  VariableDataValidationError,
} from './validation';
import { SET_VARIABLES, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from './keys';
import { decodePersistedVariableRecord } from './persistedVariable';
import {
  persistentOrderedMapFrom,
  PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';
import type { SetOwnershipSource } from './NameOwnershipIndex';

export interface VariableSetState {
  readonly id: string;
  name: string;
  variables: PersistentOrderedMap<VariableId, MaterializedVariable>;
  snapshot: MaterializedVariableSet | null;
}

export function rebuildSetState(ySet: Y.Map<unknown>, setId: string): VariableSetState {
  assertExactPersistedRecordKeys(
    ySet,
    new Set([SYS_ID, SYS_NAME, SYS_VERSION, SYS_INDEX, SET_VARIABLES]),
    new Set([SYS_ID, SYS_NAME, SET_VARIABLES]),
    'tokenSet',
  );
  assertMatchingIdentityString(ySet.get(SYS_ID), setId, 'sets.id');
  const name = ySet.get(SYS_NAME);
  assertValidSetName(name, 'sets.name');
  const variables: Array<readonly [VariableId, MaterializedVariable]> = [];
  const yVariables = ySet.get(SET_VARIABLES);
  if (!(yVariables instanceof Y.Map)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'tokenSet.tokens',
      value: String(yVariables),
    });
  }
  yVariables.forEach((yVariable, rawVariableId) => {
    const variableId = rawVariableId as VariableId;
    variables.push([
      variableId,
      deepFreeze(
        decodePersistedVariableRecord(yVariable, {
          setId,
          variableId,
        }),
      ) as MaterializedVariable,
    ]);
  });
  return {
    id: setId,
    name,
    variables: persistentOrderedMapFrom(variables),
    snapshot: null,
  };
}

export function ownershipSource(state: VariableSetState): SetOwnershipSource {
  const variables = new Map<VariableId, string>();
  for (const [variableId, variable] of state.variables) {
    if (variable.path !== undefined) variables.set(variableId, variable.path);
  }
  return { name: state.name, variables };
}

export function materializeVariableSet(state: VariableSetState): MaterializedVariableSet {
  if (state.snapshot) return state.snapshot;
  state.snapshot = Object.freeze({
    id: state.id,
    name: state.name,
    variables: state.variables,
  });
  return state.snapshot;
}
