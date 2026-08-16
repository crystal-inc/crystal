/**
 * Token-record WRITE path — the write-mirror of `tokens/shadow.ts`'s read
 * path. Pure functions that serialize a prepared record / entity into its
 * backing Y.Map (the mirror of `rebuildToken` / `rebuildThemeShadow` /
 * `rebuildThemeGroupShadow`), plus the two per-map reconcilers that diff a POJO
 * map into a Y.Map.
 *
 * Everything here takes the target Y types + data as arguments and holds no
 * store state.
 */

import * as Y from 'yjs';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import type { ThemeSetConfig, TokenSetStatus, ThemeGroup, Theme } from './types';
import type { PreparedPersistedTokenRecord } from './persistedToken';
import {
  THEME_GROUP_THEME_IDS,
  THEME_GROUP_ID,
  THEME_SET_STATUSES,
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  TOKEN_DESCRIPTION,
  TOKEN_PATH,
  TOKEN_TYPE,
  TOKEN_VALUE,
} from './keys';

export function buildTokenYMap(token: PreparedPersistedTokenRecord): Y.Map<unknown> {
  const yVar = new Y.Map<unknown>();
  yVar.set(TOKEN_PATH, token.path);
  yVar.set(TOKEN_TYPE, token.type);
  if (token.description !== undefined) yVar.set(TOKEN_DESCRIPTION, token.description);
  yVar.set(TOKEN_VALUE, token.value);
  return yVar;
}

/**
 * Patch an existing token Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
export function patchTokenFields(yMap: Y.Map<unknown>, v: PreparedPersistedTokenRecord): void {
  if (yMap.get(TOKEN_PATH) !== v.path) yMap.set(TOKEN_PATH, v.path);
  if (yMap.get(TOKEN_TYPE) !== v.type) yMap.set(TOKEN_TYPE, v.type);
  if (!shallowEqual(yMap.get(TOKEN_VALUE), v.value)) {
    yMap.set(TOKEN_VALUE, v.value);
  }
  if (yMap.get(TOKEN_DESCRIPTION) !== v.description) {
    if (v.description === undefined) yMap.delete(TOKEN_DESCRIPTION);
    else yMap.set(TOKEN_DESCRIPTION, v.description);
  }
}

export function encodeTokenSetStatuses(
  statuses: readonly ThemeSetConfig[],
): Array<{ readonly tokenSetId: string; readonly status: TokenSetStatus }> {
  return statuses.map(({ setId, status }) => ({ tokenSetId: setId, status }));
}

export function buildThemeYMap(theme: Theme): Y.Map<unknown> {
  const yTheme = new Y.Map<unknown>();
  yTheme.set(SYS_ID, theme.id);
  yTheme.set(SYS_NAME, theme.name);
  yTheme.set(SYS_VERSION, 1);
  yTheme.set(THEME_GROUP_ID, theme.groupId);
  yTheme.set(THEME_SET_STATUSES, deepClone(encodeTokenSetStatuses(theme.sets)));
  return yTheme;
}

export function buildThemeGroupYMap(group: ThemeGroup): Y.Map<unknown> {
  const yGroup = new Y.Map<unknown>();
  yGroup.set(SYS_ID, group.id);
  yGroup.set(SYS_NAME, group.name);
  yGroup.set(SYS_VERSION, 1);
  yGroup.set(THEME_GROUP_THEME_IDS, [...group.themeIds]);
  return yGroup;
}

/**
 * Reconcile `ySetStatuses` to exactly `next`: prune entries that no longer
 * appear, then upsert the rest. Idempotent writes to unchanged keys are
 * cheap — Y.Map compares values.
 */
export function writeSetStatuses(
  ySetStatuses: Y.Map<string>,
  next: ReadonlyMap<string, TokenSetStatus>,
): void {
  const keep = new Set(next.keys());
  ySetStatuses.forEach((_v, k) => {
    if (!keep.has(k)) ySetStatuses.delete(k);
  });
  for (const [k, v] of next) {
    if (ySetStatuses.get(k) !== v) ySetStatuses.set(k, v);
  }
}

export function syncStringMap(target: Y.Map<string>, source: ReadonlyMap<string, string>): void {
  for (const key of [...target.keys()]) {
    if (!source.has(key)) target.delete(key);
  }
  for (const [key, value] of source) {
    if (target.get(key) !== value) target.set(key, value);
  }
}
