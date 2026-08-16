import type { ModeSetConfig, TokenSetStatus, VariableCollection, VariableMode } from './types';
import { deepFreeze } from '@repo/shared';
import { assertValidIdentityString, VariableDataValidationError } from './validation';

const TOKEN_SET_STATUSES = new Set<TokenSetStatus>(['enabled', 'reference-only', 'disabled']);

export function isTokenSetStatus(value: unknown): value is TokenSetStatus {
  return typeof value === 'string' && TOKEN_SET_STATUSES.has(value as TokenSetStatus);
}

/**
 * The sole selectedSets preparation lane for authoring, import, update,
 * import, and CRDT shadow materialization. It validates before cloning and
 * never freezes or aliases caller-owned records.
 */
export function prepareVariableMode(mode: VariableMode): VariableMode {
  assertValidIdentityString(mode.id, 'modes.id');
  if (!Array.isArray(mode.sets)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'theme.sets',
      value: String(mode.sets),
    });
  }

  const sets: ModeSetConfig[] = [];
  const seenSetIds = new Set<string>();
  for (let index = 0; index < mode.sets.length; index += 1) {
    const selected = mode.sets[index] as ModeSetConfig | null | undefined;
    if (selected === null || typeof selected !== 'object' || Array.isArray(selected)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.sets[${index}]`,
        value: String(selected),
      });
    }
    assertValidIdentityString(selected.setId, `theme.sets[${index}].setId`);
    if (!isTokenSetStatus(selected.status)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.sets[${index}].status`,
        value: String(selected.status),
      });
    }
    if (seenSetIds.has(selected.setId)) {
      throw new VariableDataValidationError({
        reason: 'DuplicateReference',
        field: 'theme.sets',
        value: selected.setId,
      });
    }
    seenSetIds.add(selected.setId);
    sets.push({ setId: selected.setId, status: selected.status });
  }

  return deepFreeze({
    id: mode.id,
    name: mode.name,
    groupId: mode.groupId,
    sets,
  });
}

export function prepareVariableCollection(collection: VariableCollection): VariableCollection {
  assertValidIdentityString(collection.id, 'collections.id');
  if (!Array.isArray(collection.modeIds)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'collection.modeIds',
      value: String(collection.modeIds),
    });
  }
  const modeIds: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < collection.modeIds.length; index += 1) {
    const modeId = collection.modeIds[index];
    assertValidIdentityString(modeId, `collection.modeIds[${index}]`);
    if (seen.has(modeId)) {
      throw new VariableDataValidationError({
        reason: 'DuplicateReference',
        field: 'collection.modeIds',
        value: modeId,
      });
    }
    seen.add(modeId);
    modeIds.push(modeId);
  }
  return deepFreeze({
    id: collection.id,
    name: collection.name,
    modeIds,
  });
}
