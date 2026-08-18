import { deepFreeze } from '@repo/shared';
import type { TokenStore } from './TokenStore';
import type {
  Theme,
  ThemeGroup,
  ThemeGroupId,
  ThemeId,
  TokenSetStatus,
} from './types';

export type {
  Theme,
  ThemeGroup,
  ThemeGroupId,
  ThemeId,
  ThemeSetConfig,
} from './types';
import { validateName } from './validation';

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
 * Deleting a Theme can take its Group with it. The caller is told which, so
 * layers above can finish the removal in their own terms — a node's
 * `themeOverrides` is keyed by GROUP, and nothing else would know that key just
 * went away.
 */
export type ThemeDeleteResult =
  | { readonly ok: true; readonly removedGroupId: ThemeGroupId | null }
  | ThemeStoreFailure;

/**
 * Theme and Theme Group API over the TokenStore's records.
 *
 * No Theme state is duplicated: every read maps the current TokenStore shadow
 * and every write lands in those same Yjs-backed records. What this class adds
 * over reading the shadow directly is the INVARIANTS — that a Theme's Group
 * exists, that a Group's membership and its Themes' `groupId` agree — which is
 * why callers should reach for it rather than the raw store.
 */
export class ThemeStore {
  private readonly tokens: TokenStore;

  constructor(tokens: TokenStore) {
    this.tokens = tokens;
  }

  /**
   * Themes whose owning Group exists. The stored record IS the Theme, so the
   * happy path hands back the Store's own immutable shadow rather than a copy
   * — which also keeps the runtime-readonly guarantee a copy would drop. An
   * ORPHAN is filtered out rather than surfaced: a Theme naming a deleted
   * Group has no place in the model, and letting one reach the UI resolves its
   * Group name to `undefined` and turns a save into a throw.
   */
  getThemes(): ReadonlyMap<ThemeId, Theme> {
    const themes = this.tokens.getThemes();
    const groups = this.tokens.getThemeGroups();
    let orphan = false;
    for (const theme of themes.values()) {
      if (!groups.has(theme.groupId)) {
        orphan = true;
        break;
      }
    }
    if (!orphan) return themes;
    // Corrupt-document path only: a filtered copy, so it is a plain Map rather
    // than the Store's runtime-readonly shadow.
    return new Map(
      [...themes].filter(([, theme]) => groups.has(theme.groupId)),
    );
  }

  getTheme(id: ThemeId): Theme | undefined {
    return this.getThemes().get(id);
  }

  getGroups(): ReadonlyMap<ThemeGroupId, ThemeGroup> {
    return this.tokens.getThemeGroups();
  }

  getGroup(id: ThemeGroupId): ThemeGroup | undefined {
    return this.getGroups().get(id);
  }

  getActiveThemes(): ReadonlyMap<ThemeGroupId, ThemeId> {
    // A plain Map, unlike the two above: this one is a handful of entries and
    // every caller compares it against one.
    return new Map(this.tokens.getActiveThemes());
  }

  getEffectiveSetStatuses(): ReadonlyMap<string, TokenSetStatus> {
    return new Map(
      this.tokens
        .getSetOrder()
        .map((setId) => [setId, this.tokens.getTokenSetStatus(setId)] as const),
    );
  }

  createGroup(group: Omit<ThemeGroup, 'themeIds'>): ThemeGroupCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.tokens.getThemeGroup(group.id)) {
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
    const created = this.tokens.addThemeGroup({
      id: group.id,
      name: group.name,
      themeIds: [],
    });
    return created.ok
      ? deepFreeze({ ok: true, groupId: group.id })
      : mapLegacyFailure(created);
  }

  renameGroup(groupId: ThemeGroupId, name: string): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    const validName = validateName(name);
    if (!validName.ok) return invalidName(validName.reason);
    const conflictingIds = [...this.getGroups().values()]
      .filter((candidate) => candidate.id !== groupId && candidate.name === name)
      .map(({ id }) => id);
    if (conflictingIds.length > 0) {
      return failure('ThemeGroupNameConflict', conflictingIds);
    }
    // Membership is by ID, so renaming a Group rewrites nothing else. It used
    // to have to rewrite every member Theme's copy of the Group's NAME, and a
    // Theme that missed the sweep silently left its Group.
    const updated = this.tokens.updateThemeGroup(groupId, { name });
    return updated.ok ? success() : mapLegacyFailure(updated);
  }

  createTheme(theme: Theme): ThemeCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.tokens.getTheme(theme.id)) {
      return failure('DuplicateTheme', [theme.id]);
    }
    const group = this.tokens.getThemeGroup(theme.groupId);
    if (!group) return failure('MissingThemeGroup', [theme.groupId]);
    const preflight = this.preflightTheme(theme, undefined);
    if (preflight) return preflight;
    const created = this.tokens.addTheme({
      id: theme.id,
      name: theme.name,
      groupId: theme.groupId,
      sets: theme.sets.map(({ setId, status }) => ({ setId, status })),
    });
    if (!created.ok) return mapLegacyFailure(created);
    const updated = this.tokens.updateThemeGroup(theme.groupId, {
      themeIds: [...group.themeIds, theme.id],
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
    const updated = this.tokens.updateTheme(themeId, {
      ...(partial.name === undefined ? {} : { name: partial.name }),
      ...(partial.sets === undefined
        ? {}
        : { sets: partial.sets.map(({ setId, status }) => ({ setId, status })) }),
    });
    return updated.ok ? success() : mapLegacyFailure(updated);
  }

  selectTheme(groupId: ThemeGroupId, themeId: ThemeId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    if (!this.tokens.getTheme(themeId)) {
      return failure('MissingTheme', [themeId]);
    }
    if (!group.themeIds.includes(themeId)) {
      return failure('ThemeGroupMismatch', [groupId, themeId]);
    }
    this.tokens.setActiveTheme(groupId, themeId);
    return success();
  }

  unselectTheme(groupId: ThemeGroupId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (!this.tokens.getThemeGroup(groupId)) {
      return failure('MissingThemeGroup', [groupId]);
    }
    this.tokens.clearActiveTheme(groupId);
    return success();
  }

  deleteTheme(themeId: ThemeId): ThemeDeleteResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const theme = this.tokens.getTheme(themeId);
    if (!theme) {
      return failure('MissingTheme', [themeId]);
    }
    for (const [groupId, activeThemeId] of this.tokens.getActiveThemes()) {
      if (activeThemeId === themeId) this.tokens.clearActiveTheme(groupId);
    }
    for (const group of this.tokens.getThemeGroups().values()) {
      if (!group.themeIds.includes(themeId)) continue;
      this.tokens.updateThemeGroup(group.id, {
        themeIds: group.themeIds.filter((id) => id !== themeId),
      });
    }
    this.tokens.removeTheme(themeId);

    // A Theme Group IS the set of alternatives a designer picks between. With
    // its last Theme gone there is nothing left to pick, and an empty Group is
    // not a neutral leftover: it still occupies the switcher and still owns an
    // active slot that can never be filled. So it goes with the Theme.
    //
    // Only on REMOVAL. A Group created and not yet populated is a Group being
    // authored, and nothing here has removed anything from it.
    const group = this.tokens.getThemeGroup(theme.groupId);
    if (group && group.themeIds.length === 0) {
      this.tokens.removeThemeGroup(group.id);
      return { ok: true, removedGroupId: group.id };
    }
    return { ok: true, removedGroupId: null };
  }

  deleteGroup(groupId: ThemeGroupId): ThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    for (const themeId of group.themeIds) this.tokens.removeTheme(themeId);
    this.tokens.removeThemeGroup(groupId);
    return success();
  }

  private preflightTheme(theme: Theme, exceptId: ThemeId | undefined): ThemeStoreFailure | null {
    const validName = validateName(theme.name);
    if (!validName.ok) return invalidName(validName.reason);
    if (!this.tokens.getThemeGroup(theme.groupId)) {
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
      if (!this.tokens.getSet(configured.setId)) {
        return failure('MissingSet', [configured.setId]);
      }
    }
    return null;
  }

  private integrityFailure(): ThemeStoreFailure | null {
    const modes = this.tokens.getThemes();
    const groups = this.tokens.getThemeGroups();
    const owners = new Map<ThemeId, ThemeGroupId>();
    for (const group of groups.values()) {
      const inGroup = new Set<ThemeId>();
      for (const themeId of group.themeIds) {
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
    for (const [themeId, theme] of modes) {
      const owner = owners.get(themeId);
      if (owner === undefined) return failure('OrphanTheme', [themeId]);
      // The Theme's own `groupId` is the membership fact; the Group's ordered
      // list must agree with it. Two sides that can disagree is what deriving
      // membership from the list alone quietly permitted.
      if (owner !== theme.groupId) {
        return failure('DuplicateThemeMembership', [themeId, theme.groupId, owner]);
      }
    }
    for (const [groupId, themeId] of this.tokens.getActiveThemes()) {
      if (!groups.has(groupId) || owners.get(themeId) !== groupId) {
        return failure('InvalidActiveTheme', [groupId, themeId]);
      }
    }
    return null;
  }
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
    case 'ThemeGroupNameConflict':
      return failure('ThemeGroupNameConflict', result.conflictingIds);
    case 'ThemeNameConflict':
      return failure('ThemeNameConflict', result.conflictingIds);
    case 'InvalidName':
      return invalidName(result.validationError ?? 'Invalid name');
    case 'Missing':
      return failure('MissingThemeGroup');
    default:
      return failure('ThemeGroupMismatch');
  }
}
