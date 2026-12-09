import type {
  TokenThemeSetConfig,
  TokenSetStatus,
  TokenThemeGroup,
  TokenTheme,
} from './types';
import { deepFreeze } from '@repo/shared';
import {
  assertValidIdentityString,
  TokenDataValidationError,
} from './validation';

const TOKEN_SET_STATUSES = new Set<TokenSetStatus>([
  'enabled',
  'reference-only',
  'disabled',
]);

export function isTokenSetStatus(value: unknown): value is TokenSetStatus {
  return (
    typeof value === 'string' && TOKEN_SET_STATUSES.has(value as TokenSetStatus)
  );
}

/**
 * The sole selectedSets preparation lane for authoring, import, update,
 * import, and CRDT shadow materialization. It validates before cloning and
 * never freezes or aliases caller-owned records.
 */
export function prepareTokenTheme(tokenTheme: TokenTheme): TokenTheme {
  assertValidIdentityString(tokenTheme.id, 'modes.id');
  if (!Array.isArray(tokenTheme.sets)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'theme.sets',
      value: String(tokenTheme.sets),
    });
  }

  const sets: TokenThemeSetConfig[] = [];
  const seenSetIds = new Set<string>();
  for (let index = 0; index < tokenTheme.sets.length; index += 1) {
    const selected = tokenTheme.sets[index] as
      | TokenThemeSetConfig
      | null
      | undefined;
    if (
      selected === null ||
      typeof selected !== 'object' ||
      Array.isArray(selected)
    ) {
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
    id: tokenTheme.id,
    name: tokenTheme.name,
    groupId: tokenTheme.groupId,
    sets,
  });
}

export function prepareTokenThemeGroup(
  group: TokenThemeGroup,
): TokenThemeGroup {
  assertValidIdentityString(group.id, 'collections.id');
  if (!Array.isArray(group.themeIds)) {
    throw new TokenDataValidationError({
      reason: 'InvalidRelation',
      field: 'group.themeIds',
      value: String(group.themeIds),
    });
  }
  const themeIds: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < group.themeIds.length; index += 1) {
    const themeId = group.themeIds[index];
    assertValidIdentityString(themeId, `group.themeIds[${index}]`);
    if (seen.has(themeId)) {
      throw new TokenDataValidationError({
        reason: 'DuplicateReference',
        field: 'group.themeIds',
        value: themeId,
      });
    }
    seen.add(themeId);
    themeIds.push(themeId);
  }
  return deepFreeze({
    id: group.id,
    name: group.name,
    themeIds,
  });
}
