import { deepFreeze } from '@repo/shared';
import type { VariableStore } from './VariableStore';
import type { TokenSetStatus } from './types';
import { validateName } from './validation';

export type ThemeId = string;
export type ThemeGroupId = string;

export interface ThemeSetConfig {
  readonly setId: string;
  readonly status: TokenSetStatus;
}

export interface Theme {
  readonly id: ThemeId;
  readonly name: string;
  readonly groupId: ThemeGroupId;
  readonly sets: readonly ThemeSetConfig[];
}

export interface ThemeGroup {
  readonly id: ThemeGroupId;
  readonly name: string;
  readonly themeIds: readonly ThemeId[];
}

export type ThemeStoreFailureReason =
  | 'DuplicateTheme'
  | 'DuplicateThemeGroup'
  | 'ThemeNameConflict'
  | 'ThemeGroupNameConflict'
  | 'InvalidName'
  | 'MissingTheme'
  | 'MissingThemeGroup'
  | 'MissingSet'
  | 'ThemeGroupMismatch'
  | 'DuplicateSetConfig'
  | 'DuplicateThemeMembership'
  | 'DanglingThemeReference'
  | 'OrphanTheme'
  | 'InvalidActiveTheme';

export interface ThemeStoreFailure {
  readonly ok: false;
  readonly reason: ThemeStoreFailureReason;
  readonly ids?: readonly string[];
  readonly validationError?: string;
}

export type ThemeGroupCreateResult =
  | { readonly ok: true; readonly groupId: ThemeGroupId }
  | ThemeStoreFailure;
export type ThemeCreateResult =
  | { readonly ok: true; readonly themeId: ThemeId }
  | ThemeStoreFailure;
export type ThemeMutationResult = { readonly ok: true } | ThemeStoreFailure;

/**
 * Canonical Theme API over the existing mode/collection storage boundary.
 * No Theme state is duplicated: every read maps the current VariableStore
 * shadows and every write lands in those same Yjs-backed records.
 */
export class ThemeStore {
  private readonly variables: VariableStore;

  constructor(variables: VariableStore) {
    this.variables = variables;
  }

  getThemes(): ReadonlyMap<ThemeId, Theme> {
    const groupByTheme = this.groupByTheme();
    const themes = new Map<ThemeId, Theme>();
    for (const mode of this.variables.getVariableModes().values()) {
      const groupId = groupByTheme.get(mode.id);
      if (!groupId) continue;
      themes.set(
        mode.id,
        deepFreeze({
          id: mode.id,
          name: mode.name,
          groupId,
          sets: mode.selectedSets.map(({ setId, status }) => ({
            setId,
            status: fromStorageStatus(status),
          })),
        }),
      );
    }
    return themes;
  }

  getTheme(id: ThemeId): Theme | undefined {
    return this.getThemes().get(id);
  }

  getGroups(): ReadonlyMap<ThemeGroupId, ThemeGroup> {
    return new Map(
      [...this.variables.getVariableCollections()].map(([id, collection]) => [
        id,
        deepFreeze({
          id,
          name: collection.name,
          themeIds: [...collection.modeIds],
        }),
      ]),
    );
  }

  getGroup(id: ThemeGroupId): ThemeGroup | undefined {
    return this.getGroups().get(id);
  }

  getActiveThemes(): ReadonlyMap<ThemeGroupId, ThemeId> {
    return new Map(this.variables.getActiveVariableModes());
  }

  getEffectiveSetStatuses(): ReadonlyMap<string, TokenSetStatus> {
    return new Map(
      this.variables
        .getSetOrder()
        .map((setId) => [setId, this.variables.getTokenSetStatus(setId)] as const),
    );
  }

  createGroup(group: Omit<ThemeGroup, 'themeIds'>): ThemeGroupCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.variables.getVariableCollection(group.id)) {
      return failure('DuplicateThemeGroup', [group.id]);
    }
    const validName = validateName(group.name);
    if (!validName.ok) return invalidName(validName.reason);
    const conflictingIds = [...this.getGroups().values()]
      .filter((candidate) => candidate.name === group.name)
      .map(({ id }) => id);
    if (conflictingIds.length > 0) {
      return failure('ThemeGroupNameConflict', conflictingIds);
    }
    const created = this.variables.addVariableCollection({
      id: group.id,
      name: group.name,
      modeIds: [],
    });
    return created.ok
      ? deepFreeze({ ok: true, groupId: group.id })
      : mapLegacyFailure(created);
  }

  renameGroup(groupId: ThemeGroupId, name: string): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.variables.getVariableCollection(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    const validName = validateName(name);
    if (!validName.ok) return invalidName(validName.reason);
    const conflictingIds = [...this.getGroups().values()]
      .filter((candidate) => candidate.id !== groupId && candidate.name === name)
      .map(({ id }) => id);
    if (conflictingIds.length > 0) {
      return failure('ThemeGroupNameConflict', conflictingIds);
    }
    const updated = this.variables.updateVariableCollection(groupId, { name });
    if (!updated.ok) return mapLegacyFailure(updated);
    for (const themeId of group.modeIds) {
      const theme = this.variables.getVariableMode(themeId);
      if (theme) this.variables.updateVariableMode(themeId, { group: name });
    }
    return success();
  }

  createTheme(theme: Theme): ThemeCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.variables.getVariableMode(theme.id)) {
      return failure('DuplicateTheme', [theme.id]);
    }
    const group = this.variables.getVariableCollection(theme.groupId);
    if (!group) return failure('MissingThemeGroup', [theme.groupId]);
    const preflight = this.preflightTheme(theme, undefined);
    if (preflight) return preflight;
    const created = this.variables.addVariableMode({
      id: theme.id,
      name: theme.name,
      group: group.name,
      selectedSets: theme.sets.map(({ setId, status }) => ({
        setId,
        status: toStorageStatus(status),
      })),
    });
    if (!created.ok) return mapLegacyFailure(created);
    const updated = this.variables.updateVariableCollection(theme.groupId, {
      modeIds: [...group.modeIds, theme.id],
    });
    return updated.ok
      ? deepFreeze({ ok: true, themeId: theme.id })
      : mapLegacyFailure(updated);
  }

  editTheme(
    themeId: ThemeId,
    partial: Partial<Pick<Theme, 'name' | 'sets'>>,
  ): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const current = this.getTheme(themeId);
    if (!current) return failure('MissingTheme', [themeId]);
    const next = { ...current, ...partial };
    const preflight = this.preflightTheme(next, themeId);
    if (preflight) return preflight;
    const updated = this.variables.updateVariableMode(themeId, {
      ...(partial.name === undefined ? {} : { name: partial.name }),
      ...(partial.sets === undefined
        ? {}
        : {
            selectedSets: partial.sets.map(({ setId, status }) => ({
              setId,
              status: toStorageStatus(status),
            })),
          }),
    });
    return updated.ok ? success() : mapLegacyFailure(updated);
  }

  selectTheme(groupId: ThemeGroupId, themeId: ThemeId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.variables.getVariableCollection(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    if (!this.variables.getVariableMode(themeId)) {
      return failure('MissingTheme', [themeId]);
    }
    if (!group.modeIds.includes(themeId)) {
      return failure('ThemeGroupMismatch', [groupId, themeId]);
    }
    this.variables.setActiveVariableMode(groupId, themeId);
    return success();
  }

  unselectTheme(groupId: ThemeGroupId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (!this.variables.getVariableCollection(groupId)) {
      return failure('MissingThemeGroup', [groupId]);
    }
    this.variables.clearActiveVariableMode(groupId);
    return success();
  }

  deleteTheme(themeId: ThemeId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (!this.variables.getVariableMode(themeId)) {
      return failure('MissingTheme', [themeId]);
    }
    for (const [groupId, activeThemeId] of this.variables.getActiveVariableModes()) {
      if (activeThemeId === themeId) this.variables.clearActiveVariableMode(groupId);
    }
    for (const group of this.variables.getVariableCollections().values()) {
      if (!group.modeIds.includes(themeId)) continue;
      this.variables.updateVariableCollection(group.id, {
        modeIds: group.modeIds.filter((id) => id !== themeId),
      });
    }
    this.variables.removeVariableMode(themeId);
    return success();
  }

  deleteGroup(groupId: ThemeGroupId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.variables.getVariableCollection(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    for (const themeId of group.modeIds) this.variables.removeVariableMode(themeId);
    this.variables.removeVariableCollection(groupId);
    return success();
  }

  private preflightTheme(theme: Theme, exceptId: ThemeId | undefined): ThemeStoreFailure | null {
    const validName = validateName(theme.name);
    if (!validName.ok) return invalidName(validName.reason);
    if (!this.variables.getVariableCollection(theme.groupId)) {
      return failure('MissingThemeGroup', [theme.groupId]);
    }
    const conflicts = [...this.getThemes().values()]
      .filter(
        (candidate) =>
          candidate.id !== exceptId &&
          candidate.groupId === theme.groupId &&
          candidate.name === theme.name,
      )
      .map(({ id }) => id);
    if (conflicts.length > 0) return failure('ThemeNameConflict', conflicts);
    const seen = new Set<string>();
    for (const configured of theme.sets) {
      if (seen.has(configured.setId)) {
        return failure('DuplicateSetConfig', [configured.setId]);
      }
      seen.add(configured.setId);
      if (!this.variables.getSet(configured.setId)) {
        return failure('MissingSet', [configured.setId]);
      }
    }
    return null;
  }

  private groupByTheme(): ReadonlyMap<ThemeId, ThemeGroupId> {
    const groups = new Map<ThemeId, ThemeGroupId>();
    for (const group of this.variables.getVariableCollections().values()) {
      for (const themeId of group.modeIds) {
        if (!groups.has(themeId)) groups.set(themeId, group.id);
      }
    }
    return groups;
  }

  private integrityFailure(): ThemeStoreFailure | null {
    const modes = this.variables.getVariableModes();
    const groups = this.variables.getVariableCollections();
    const owners = new Map<ThemeId, ThemeGroupId>();
    for (const group of groups.values()) {
      const inGroup = new Set<ThemeId>();
      for (const themeId of group.modeIds) {
        if (inGroup.has(themeId)) {
          return failure('DuplicateThemeMembership', [themeId, group.id, group.id]);
        }
        inGroup.add(themeId);
        if (!modes.has(themeId)) {
          return failure('DanglingThemeReference', [group.id, themeId]);
        }
        const owner = owners.get(themeId);
        if (owner !== undefined && owner !== group.id) {
          return failure('DuplicateThemeMembership', [themeId, owner, group.id]);
        }
        owners.set(themeId, group.id);
      }
    }
    for (const themeId of modes.keys()) {
      if (!owners.has(themeId)) return failure('OrphanTheme', [themeId]);
    }
    for (const [groupId, themeId] of this.variables.getActiveVariableModes()) {
      if (!groups.has(groupId) || owners.get(themeId) !== groupId) {
        return failure('InvalidActiveTheme', [groupId, themeId]);
      }
    }
    return null;
  }
}

function toStorageStatus(status: TokenSetStatus): 'enabled' | 'source' | 'disabled' {
  return status === 'reference-only' ? 'source' : status;
}

function fromStorageStatus(status: 'enabled' | 'source' | 'disabled'): TokenSetStatus {
  return status === 'source' ? 'reference-only' : status;
}

function success(): ThemeMutationResult {
  return deepFreeze({ ok: true });
}

function failure(reason: ThemeStoreFailureReason, ids?: readonly string[]): ThemeStoreFailure {
  return deepFreeze({ ok: false, reason, ...(ids ? { ids: [...ids] } : {}) });
}

function invalidName(validationError: string): ThemeStoreFailure {
  return deepFreeze({ ok: false, reason: 'InvalidName', validationError });
}

function mapLegacyFailure(
  result: { readonly ok: false; readonly reason: string; readonly conflictingIds?: readonly string[]; readonly validationError?: string },
): ThemeStoreFailure {
  switch (result.reason) {
    case 'VariableCollectionNameConflict':
      return failure('ThemeGroupNameConflict', result.conflictingIds);
    case 'VariableModeNameConflict':
      return failure('ThemeNameConflict', result.conflictingIds);
    case 'InvalidName':
      return invalidName(result.validationError ?? 'Invalid name');
    case 'Missing':
      return failure('MissingThemeGroup');
    default:
      return failure('ThemeGroupMismatch');
  }
}
