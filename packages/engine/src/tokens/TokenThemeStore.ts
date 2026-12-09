import { deepFreeze } from '@repo/shared';
import type { TokenStore } from './TokenStore';
import type {
  TokenTheme,
  TokenThemeGroup,
  TokenThemeGroupId,
  TokenThemeId,
  TokenSetStatus,
} from './types';

export type {
  TokenTheme,
  TokenThemeGroup,
  TokenThemeGroupId,
  TokenThemeId,
  TokenThemeSetConfig,
} from './types';
import { validateName } from './validation';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from './ungroupedThemes';

export type TokenThemeStoreFailureReason =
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

export interface TokenThemeStoreFailure {
  readonly ok: false;
  readonly reason: TokenThemeStoreFailureReason;
  readonly ids?: readonly string[];
  readonly validationError?: string;
}

export type TokenThemeGroupCreateResult =
  | { readonly ok: true; readonly groupId: TokenThemeGroupId }
  | TokenThemeStoreFailure;
export type TokenThemeCreateResult =
  | { readonly ok: true; readonly themeId: TokenThemeId }
  | TokenThemeStoreFailure;
export type TokenThemeMutationResult =
  | { readonly ok: true }
  | TokenThemeStoreFailure;
/**
 * Deleting a Token Theme can take its Group with it. The caller is told which, so
 * layers above can finish the removal in their own terms — a node's
 * `themeOverrides` is keyed by GROUP, and nothing else would know that key just
 * went away.
 */
export type TokenThemeDeleteResult =
  | { readonly ok: true; readonly removedGroupId: TokenThemeGroupId | null }
  | TokenThemeStoreFailure;

/**
 * Token Theme and Token Theme Group API over the TokenStore's records.
 *
 * No Token Theme state is duplicated: every read maps the current TokenStore shadow
 * and every write lands in those same Yjs-backed records. What this class adds
 * over reading the shadow directly is the INVARIANTS — that a Token Theme's Group
 * exists, that a Group's membership and its Token Themes' `groupId` agree — which is
 * why callers should reach for it rather than the raw store.
 */
export class TokenThemeStore {
  private readonly tokens: TokenStore;

  constructor(tokens: TokenStore) {
    this.tokens = tokens;
  }

  /**
   * Token Themes whose owning Group exists. The stored record IS the Token Theme, so the
   * happy path hands back the Store's own immutable shadow rather than a copy
   * — which also keeps the runtime-readonly guarantee a copy would drop. An
   * ORPHAN is filtered out rather than surfaced: a Token Theme naming a deleted
   * Group has no place in the model, and letting one reach the UI resolves its
   * Group name to `undefined` and turns a save into a throw.
   */
  getTokenThemes(): ReadonlyMap<TokenThemeId, TokenTheme> {
    const themes = this.tokens.getTokenThemes();
    const groups = this.tokens.getTokenThemeGroups();
    let orphan = false;
    for (const tokenTheme of themes.values()) {
      if (!groups.has(tokenTheme.groupId)) {
        orphan = true;
        break;
      }
    }
    if (!orphan) return themes;
    // Corrupt-document path only: a filtered copy, so it is a plain Map rather
    // than the Store's runtime-readonly shadow.
    return new Map(
      [...themes].filter(([, tokenTheme]) => groups.has(tokenTheme.groupId)),
    );
  }

  getTokenTheme(id: TokenThemeId): TokenTheme | undefined {
    return this.getTokenThemes().get(id);
  }

  getGroups(): ReadonlyMap<TokenThemeGroupId, TokenThemeGroup> {
    return this.tokens.getTokenThemeGroups();
  }

  getGroup(id: TokenThemeGroupId): TokenThemeGroup | undefined {
    return this.getGroups().get(id);
  }

  getActiveTokenThemes(): ReadonlyMap<TokenThemeGroupId, TokenThemeId> {
    // A plain Map, unlike the two above: this one is a handful of entries and
    // every caller compares it against one.
    return new Map(this.tokens.getActiveTokenThemes());
  }

  getEffectiveSetStatuses(): ReadonlyMap<string, TokenSetStatus> {
    return new Map(
      this.tokens
        .getSetOrder()
        .map((setId) => [setId, this.tokens.getTokenSetStatus(setId)] as const),
    );
  }

  createGroup(
    group: Omit<TokenThemeGroup, 'themeIds'>,
  ): TokenThemeGroupCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.tokens.getTokenThemeGroup(group.id)) {
      return failure('DuplicateThemeGroup', [group.id]);
    }
    const validName = validateName(group.name);
    if (!validName.ok) return invalidName(validName.reason);
    const conflictingIds = [...this.getGroups().values()]
      .filter(
        (candidate) =>
          group.id !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
          candidate.id !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
          candidate.name === group.name,
      )
      .map(({ id }) => id);
    if (conflictingIds.length > 0) {
      return failure('ThemeGroupNameConflict', conflictingIds);
    }
    const created = this.tokens.addTokenThemeGroup({
      id: group.id,
      name: group.name,
      themeIds: [],
    });
    return created.ok
      ? deepFreeze({ ok: true, groupId: group.id })
      : mapLegacyFailure(created);
  }

  renameGroup(
    groupId: TokenThemeGroupId,
    name: string,
  ): TokenThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getTokenThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    const validName = validateName(name);
    if (!validName.ok) return invalidName(validName.reason);
    const conflictingIds = [...this.getGroups().values()]
      .filter(
        (candidate) =>
          groupId !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
          candidate.id !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
          candidate.id !== groupId &&
          candidate.name === name,
      )
      .map(({ id }) => id);
    if (conflictingIds.length > 0) {
      return failure('ThemeGroupNameConflict', conflictingIds);
    }
    // Membership is by ID, so renaming a Group rewrites nothing else. It used
    // to have to rewrite every member Token Theme's copy of the Group's NAME, and a
    // Token Theme that missed the sweep silently left its Group.
    const updated = this.tokens.updateTokenThemeGroup(groupId, { name });
    return updated.ok ? success() : mapLegacyFailure(updated);
  }

  createTokenTheme(tokenTheme: TokenTheme): TokenThemeCreateResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (this.tokens.getTokenTheme(tokenTheme.id)) {
      return failure('DuplicateTheme', [tokenTheme.id]);
    }
    const group = this.tokens.getTokenThemeGroup(tokenTheme.groupId);
    if (!group) return failure('MissingThemeGroup', [tokenTheme.groupId]);
    const preflight = this.preflightTokenTheme(tokenTheme, undefined);
    if (preflight) return preflight;
    const created = this.tokens.addTokenTheme({
      id: tokenTheme.id,
      name: tokenTheme.name,
      groupId: tokenTheme.groupId,
      sets: tokenTheme.sets.map(({ setId, status }) => ({ setId, status })),
    });
    if (!created.ok) return mapLegacyFailure(created);
    const updated = this.tokens.updateTokenThemeGroup(tokenTheme.groupId, {
      themeIds: [...group.themeIds, tokenTheme.id],
    });
    return updated.ok
      ? deepFreeze({ ok: true, themeId: tokenTheme.id })
      : mapLegacyFailure(updated);
  }

  editTokenTheme(
    themeId: TokenThemeId,
    partial: Partial<Pick<TokenTheme, 'name' | 'sets'>>,
  ): TokenThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const current = this.getTokenTheme(themeId);
    if (!current) return failure('MissingTheme', [themeId]);
    const next = { ...current, ...partial };
    const preflight = this.preflightTokenTheme(next, themeId);
    if (preflight) return preflight;
    const updated = this.tokens.updateTokenTheme(themeId, {
      ...(partial.name === undefined ? {} : { name: partial.name }),
      ...(partial.sets === undefined
        ? {}
        : {
            sets: partial.sets.map(({ setId, status }) => ({ setId, status })),
          }),
    });
    return updated.ok ? success() : mapLegacyFailure(updated);
  }

  selectTokenTheme(
    groupId: TokenThemeGroupId,
    themeId: TokenThemeId,
  ): TokenThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getTokenThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    if (!this.tokens.getTokenTheme(themeId)) {
      return failure('MissingTheme', [themeId]);
    }
    if (!group.themeIds.includes(themeId)) {
      return failure('ThemeGroupMismatch', [groupId, themeId]);
    }
    this.tokens.setActiveTokenTheme(groupId, themeId);
    return success();
  }

  unselectTokenTheme(groupId: TokenThemeGroupId): TokenThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    if (!this.tokens.getTokenThemeGroup(groupId)) {
      return failure('MissingThemeGroup', [groupId]);
    }
    this.tokens.clearActiveTokenTheme(groupId);
    return success();
  }

  deleteTokenTheme(themeId: TokenThemeId): TokenThemeDeleteResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const tokenTheme = this.tokens.getTokenTheme(themeId);
    if (!tokenTheme) {
      return failure('MissingTheme', [themeId]);
    }
    for (const [
      groupId,
      activeTokenThemeId,
    ] of this.tokens.getActiveTokenThemes()) {
      if (activeTokenThemeId === themeId)
        this.tokens.clearActiveTokenTheme(groupId);
    }
    for (const group of this.tokens.getTokenThemeGroups().values()) {
      if (!group.themeIds.includes(themeId)) continue;
      this.tokens.updateTokenThemeGroup(group.id, {
        themeIds: group.themeIds.filter((id) => id !== themeId),
      });
    }
    this.tokens.removeTokenTheme(themeId);

    // A Token Theme Group IS the set of alternatives a designer picks between. With
    // its last Token Theme gone there is nothing left to pick, and an empty Group is
    // not a neutral leftover: it still occupies the switcher and still owns an
    // active slot that can never be filled. So it goes with the Token Theme.
    //
    // Only on REMOVAL. A Group created and not yet populated is a Group being
    // authored, and nothing here has removed anything from it.
    const group = this.tokens.getTokenThemeGroup(tokenTheme.groupId);
    if (group && group.themeIds.length === 0) {
      this.tokens.removeTokenThemeGroup(group.id);
      return { ok: true, removedGroupId: group.id };
    }
    return { ok: true, removedGroupId: null };
  }

  deleteGroup(groupId: TokenThemeGroupId): TokenThemeMutationResult {
    const integrity = this.integrityFailure();
    if (integrity) return integrity;
    const group = this.tokens.getTokenThemeGroup(groupId);
    if (!group) return failure('MissingThemeGroup', [groupId]);
    for (const themeId of group.themeIds) this.tokens.removeTokenTheme(themeId);
    this.tokens.removeTokenThemeGroup(groupId);
    return success();
  }

  private preflightTokenTheme(
    tokenTheme: TokenTheme,
    exceptId: TokenThemeId | undefined,
  ): TokenThemeStoreFailure | null {
    const validName = validateName(tokenTheme.name);
    if (!validName.ok) return invalidName(validName.reason);
    if (!this.tokens.getTokenThemeGroup(tokenTheme.groupId)) {
      return failure('MissingThemeGroup', [tokenTheme.groupId]);
    }
    const conflicts = [...this.getTokenThemes().values()]
      .filter(
        (candidate) =>
          candidate.id !== exceptId &&
          candidate.groupId === tokenTheme.groupId &&
          candidate.name === tokenTheme.name,
      )
      .map(({ id }) => id);
    if (conflicts.length > 0) return failure('ThemeNameConflict', conflicts);
    const seen = new Set<string>();
    for (const configured of tokenTheme.sets) {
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

  private integrityFailure(): TokenThemeStoreFailure | null {
    const modes = this.tokens.getTokenThemes();
    const groups = this.tokens.getTokenThemeGroups();
    const owners = new Map<TokenThemeId, TokenThemeGroupId>();
    for (const group of groups.values()) {
      const inGroup = new Set<TokenThemeId>();
      for (const themeId of group.themeIds) {
        if (inGroup.has(themeId)) {
          return failure('DuplicateThemeMembership', [
            themeId,
            group.id,
            group.id,
          ]);
        }
        inGroup.add(themeId);
        if (!modes.has(themeId)) {
          return failure('DanglingThemeReference', [group.id, themeId]);
        }
        const owner = owners.get(themeId);
        if (owner !== undefined && owner !== group.id) {
          return failure('DuplicateThemeMembership', [
            themeId,
            owner,
            group.id,
          ]);
        }
        owners.set(themeId, group.id);
      }
    }
    for (const [themeId, tokenTheme] of modes) {
      const owner = owners.get(themeId);
      if (owner === undefined) return failure('OrphanTheme', [themeId]);
      // The Token Theme's own `groupId` is the membership fact; the Group's ordered
      // list must agree with it. Two sides that can disagree is what deriving
      // membership from the list alone quietly permitted.
      if (owner !== tokenTheme.groupId) {
        return failure('DuplicateThemeMembership', [
          themeId,
          tokenTheme.groupId,
          owner,
        ]);
      }
    }
    for (const [groupId, themeId] of this.tokens.getActiveTokenThemes()) {
      if (!groups.has(groupId) || owners.get(themeId) !== groupId) {
        return failure('InvalidActiveTheme', [groupId, themeId]);
      }
    }
    return null;
  }
}

function success(): TokenThemeMutationResult {
  return deepFreeze({ ok: true });
}

function failure(
  reason: TokenThemeStoreFailureReason,
  ids?: readonly string[],
): TokenThemeStoreFailure {
  return deepFreeze({ ok: false, reason, ...(ids ? { ids: [...ids] } : {}) });
}

function invalidName(validationError: string): TokenThemeStoreFailure {
  return deepFreeze({ ok: false, reason: 'InvalidName', validationError });
}

function mapLegacyFailure(result: {
  readonly ok: false;
  readonly reason: string;
  readonly conflictingIds?: readonly string[];
  readonly validationError?: string;
}): TokenThemeStoreFailure {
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
