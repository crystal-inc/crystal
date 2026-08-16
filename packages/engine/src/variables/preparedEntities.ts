import type { ThemeSetConfig, TokenSetStatus, ThemeGroup, Theme } from './types';
import { deepFreeze } from '@repo/shared';
import { assertValidIdentityString, TokenDataValidationError } from './validation';

const TOKEN_SET_STATUSES = new Set<TokenSetStatus>(['enabled', 'reference-only', 'disabled']);

export function isTokenSetStatus(value: unknown): value is TokenSetStatus {
  return typeof value === 'string' && TOKEN_SET_STATUSES.has(value as TokenSetStatus);
}

/**
 * The sole selectedSets preparation lane for authoring, import, update,
 * import, and CRDT shadow materialization. It validates before cloning and
 * never freezes or aliases caller-owned records.
 */
export function prepareTheme(mode: Theme): Theme {
  assertValidIdentityString(mode.id, 'modes.id');
  if (!Array.isArray(mode.sets)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'theme.sets',
      value: String(mode.sets),
    });
  }

  const sets: ThemeSetConfig[] = [];
  const seenSetIds = new Set<string>();
  for (let index = 0; index < mode.sets.length; index += 1) {
    const selected = mode.sets[index] as ThemeSetConfig | null | undefined;
    if (selected === null || typeof selected !== 'object' || Array.isArray(selected)) {
      throw new TokenDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.sets[${index}]`,
        value: String(selected),
      });
    }
    assertValidIdentityString(selected.setId, `theme.sets[${index}].setId`);
    if (!isTokenSetStatus(selected.status)) {
      throw new TokenDataValidationError({
        reason: 'InvalidRelation',
        field: `theme.sets[${index}].status`,
        value: String(selected.status),
      });
    }
    if (seenSetIds.has(selected.setId)) {
      throw new TokenDataValidationError({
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

export function prepareThemeGroup(collection: ThemeGroup): ThemeGroup {
  assertValidIdentityString(collection.id, 'collections.id');
  if (!Array.isArray(collection.themeIds)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'collection.themeIds',
      value: String(collection.themeIds),
    });
  }
  const themeIds: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < collection.themeIds.length; index += 1) {
    const modeId = collection.themeIds[index];
    assertValidIdentityString(modeId, `collection.themeIds[${index}]`);
    if (seen.has(modeId)) {
      throw new TokenDataValidationError({
        reason: 'DuplicateReference',
        field: 'collection.themeIds',
        value: modeId,
      });
    }
    seen.add(modeId);
    themeIds.push(modeId);
  }
  return deepFreeze({
    id: collection.id,
    name: collection.name,
    themeIds,
  });
}
