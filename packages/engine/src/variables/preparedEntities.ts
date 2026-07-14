import type { ModeSetConfig, VariableCollection, VariableMode } from './types';
import { deepFreezePersistedData } from './persistedVariable';
import { assertValidIdentityString, VariableDataValidationError } from './validation';

const MODE_SET_STATUSES = new Set<ModeSetConfig['status']>(['enabled', 'source', 'disabled']);

export function isSetStatus(value: unknown): value is ModeSetConfig['status'] {
  return typeof value === 'string' && MODE_SET_STATUSES.has(value as ModeSetConfig['status']);
}

/**
 * The sole selectedSets preparation lane for authoring, restore, update,
 * import, and CRDT shadow materialization. It validates before cloning and
 * never freezes or aliases caller-owned records.
 */
export function prepareVariableMode(mode: VariableMode): VariableMode {
  assertValidIdentityString(mode.id, 'modes.id');
  if (!Array.isArray(mode.selectedSets)) {
    throw new VariableDataValidationError({
      reason: 'InvalidRelation',
      field: 'mode.selectedSets',
      value: String(mode.selectedSets),
    });
  }

  const selectedSets: ModeSetConfig[] = [];
  const seenSetIds = new Set<string>();
  for (let index = 0; index < mode.selectedSets.length; index += 1) {
    const selected = mode.selectedSets[index] as ModeSetConfig | null | undefined;
    if (selected === null || typeof selected !== 'object' || Array.isArray(selected)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `mode.selectedSets[${index}]`,
        value: String(selected),
      });
    }
    assertValidIdentityString(selected.setId, `mode.selectedSets[${index}].setId`);
    if (!isSetStatus(selected.status)) {
      throw new VariableDataValidationError({
        reason: 'InvalidRelation',
        field: `mode.selectedSets[${index}].status`,
        value: String(selected.status),
      });
    }
    if (seenSetIds.has(selected.setId)) {
      throw new VariableDataValidationError({
        reason: 'DuplicateReference',
        field: 'mode.selectedSets',
        value: selected.setId,
      });
    }
    seenSetIds.add(selected.setId);
    selectedSets.push({ setId: selected.setId, status: selected.status });
  }

  return deepFreezePersistedData({
    id: mode.id,
    name: mode.name,
    group: mode.group,
    selectedSets,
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
  return deepFreezePersistedData({
    id: collection.id,
    name: collection.name,
    modeIds,
  });
}
