/**
 * Which Token paths can resolve differently after a store change, in ANY
 * resolution context — the global one and every node-scoped Token Theme
 * override alike.
 *
 * A path's entry in a context is decided by the Sets that define it: their
 * effective Tokens at that path, their relative order, and their status in
 * that context. A Set's status in any context is decided by its manual
 * fallback, the entries Token Themes give it, which Token Themes are active,
 * and whether an active pair is valid at all. So comparing those inputs Set by
 * Set finds every path that can move without enumerating the contexts in use.
 * The answer may include paths that resolve the same; it never omits one that
 * does not. A changed base font size can change any value, so it answers `all`.
 */

import type {
  MaterializedToken,
  TokenSetStatus,
  TokenTheme,
  TokenThemeGroup,
} from './types';

export interface TokenResolutionEnvironment {
  readonly baseFontSize: number;
  readonly setOrder: readonly string[];
  readonly manualStatuses: ReadonlyMap<string, TokenSetStatus>;
  readonly tokensBySet: ReadonlyMap<string, ReadonlyMap<string, readonly MaterializedToken[]>>;
  readonly themes: ReadonlyMap<string, TokenTheme>;
  readonly groups: ReadonlyMap<string, TokenThemeGroup>;
  readonly activeThemes: ReadonlyMap<string, string>;
}

export type TokenResolutionEnvironmentChange =
  | { readonly kind: 'all' }
  | { readonly kind: 'paths'; readonly paths: ReadonlySet<string> };

export function diffTokenResolutionEnvironments(
  before: TokenResolutionEnvironment,
  after: TokenResolutionEnvironment,
): TokenResolutionEnvironmentChange {
  if (before.baseFontSize !== after.baseFontSize) return { kind: 'all' };
  // No active Token Theme falls back to manual statuses for every Set.
  if ((before.activeThemes.size === 0) !== (after.activeThemes.size === 0)) return { kind: 'all' };
  // An invalid active pair disables every Set in each context that uses it.
  const validBefore = validThemePairs(before);
  const validAfter = validThemePairs(after);
  if (!sameSet(validBefore, validAfter)) return { kind: 'all' };

  // Sets whose status can differ in some context.
  const touched = new Set<string>();
  for (const setId of new Set([...before.setOrder, ...after.setOrder])) {
    if (before.manualStatuses.get(setId) !== after.manualStatuses.get(setId)) touched.add(setId);
  }
  for (const themeId of new Set([...before.themes.keys(), ...after.themes.keys()])) {
    addDifferentEntries(touched, before.themes.get(themeId), after.themes.get(themeId));
  }
  for (const groupId of new Set([...before.activeThemes.keys(), ...after.activeThemes.keys()])) {
    const beforeThemeId = before.activeThemes.get(groupId);
    const afterThemeId = after.activeThemes.get(groupId);
    if (beforeThemeId === afterThemeId) continue;
    if (
      (beforeThemeId !== undefined && !validBefore.has(pairKey(groupId, beforeThemeId))) ||
      (afterThemeId !== undefined && !validAfter.has(pairKey(groupId, afterThemeId)))
    ) {
      return { kind: 'all' };
    }
    addDifferentEntries(
      touched,
      beforeThemeId === undefined ? undefined : before.themes.get(beforeThemeId),
      afterThemeId === undefined ? undefined : after.themes.get(afterThemeId),
    );
  }

  // A path resolves from the Sets defining it, in their order, with their statuses.
  const beforeDefiners = definersByPath(before);
  const afterDefiners = definersByPath(after);
  const paths = new Set<string>();
  for (const path of new Set([...beforeDefiners.keys(), ...afterDefiners.keys()])) {
    const definers = beforeDefiners.get(path) ?? [];
    const next = afterDefiners.get(path) ?? [];
    if (
      definers.length !== next.length ||
      definers.some((setId, index) => setId !== next[index]) ||
      definers.some(
        (setId) =>
          touched.has(setId) ||
          !sameTokens(before.tokensBySet.get(setId)?.get(path), after.tokensBySet.get(setId)?.get(path)),
      )
    ) {
      paths.add(path);
    }
  }
  return { kind: 'paths', paths };
}

function definersByPath(environment: TokenResolutionEnvironment): Map<string, string[]> {
  const definers = new Map<string, string[]>();
  for (const setId of environment.setOrder) {
    for (const path of environment.tokensBySet.get(setId)?.keys() ?? []) {
      const sets = definers.get(path);
      if (sets) sets.push(setId);
      else definers.set(path, [setId]);
    }
  }
  return definers;
}

function pairKey(groupId: string, themeId: string): string {
  return `${groupId.length}:${groupId}${themeId}`;
}

function validThemePairs(environment: TokenResolutionEnvironment): Set<string> {
  const pairs = new Set<string>();
  for (const [groupId, group] of environment.groups) {
    for (const themeId of group.themeIds) {
      if (environment.themes.has(themeId)) pairs.add(pairKey(groupId, themeId));
    }
  }
  return pairs;
}

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const value of left) if (!right.has(value)) return false;
  return true;
}

/** Every status a Token Theme gives each Set (a Set may be listed twice). */
function themeEntries(theme: TokenTheme | undefined): Map<string, string> {
  const entries = new Map<string, string[]>();
  for (const { setId, status } of theme?.sets ?? []) {
    const statuses = entries.get(setId);
    if (statuses) statuses.push(status);
    else entries.set(setId, [status]);
  }
  return new Map([...entries].map(([setId, statuses]) => [setId, statuses.sort().join()]));
}

/** Sets whose status contribution differs between two Token Themes. */
function addDifferentEntries(
  touched: Set<string>,
  before: TokenTheme | undefined,
  after: TokenTheme | undefined,
): void {
  if (before === after) return;
  const beforeEntries = themeEntries(before);
  const afterEntries = themeEntries(after);
  for (const setId of new Set([...beforeEntries.keys(), ...afterEntries.keys()])) {
    if (beforeEntries.get(setId) !== afterEntries.get(setId)) touched.add(setId);
  }
}

function sameTokens(
  before: readonly MaterializedToken[] | undefined,
  after: readonly MaterializedToken[] | undefined,
): boolean {
  if (before === after) return true;
  if (!before || !after || before.length !== after.length) return false;
  return before.every((token, index) => {
    const other = after[index]!;
    return (
      token === other ||
      (token.id === other.id &&
        token.type === other.type &&
        JSON.stringify(token.value) === JSON.stringify(other.value))
    );
  });
}
