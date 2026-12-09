/**
 * Token-record WRITE path — the write-mirror of `tokens/shadow.ts`'s read
 * path. Pure functions that serialize a prepared record / entity into its
 * backing Y.Map (the mirror of `rebuildToken` / `rebuildTokenThemeShadow` /
 * `rebuildTokenThemeGroupShadow`), plus the two per-map reconcilers that diff
 * a POJO map into a Y.Map.
 *
 * Everything here takes the target Y types + data as arguments and holds no
 * store state.
 */

import * as Y from 'yjs';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import type {
  TokenThemeSetConfig,
  TokenSetStatus,
  TokenThemeGroup,
  TokenTheme,
} from './types';
import type { PreparedPersistedTokenRecord } from './persistedToken';
import {
  TOKEN_THEME_GROUP_THEME_IDS,
  TOKEN_THEME_GROUP_ID,
  TOKEN_THEME_SET_STATUSES,
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  TOKEN_DESCRIPTION,
  TOKEN_PATH,
  TOKEN_SET_ID,
  TOKEN_TYPE,
  TOKEN_VALUE,
} from './keys';

export function buildTokenYMap(
  token: PreparedPersistedTokenRecord,
): Y.Map<unknown> {
  const yVar = new Y.Map<unknown>();
  yVar.set(TOKEN_PATH, token.path);
  yVar.set(TOKEN_TYPE, token.type);
  if (token.description !== undefined)
    yVar.set(TOKEN_DESCRIPTION, token.description);
  yVar.set(TOKEN_VALUE, token.value);
  return yVar;
}

/** A flat (`TOKENS_ROOT`) record: the token body plus its set membership. */
export function buildFlatTokenYMap(
  token: PreparedPersistedTokenRecord,
): Y.Map<unknown> {
  const yToken = buildTokenYMap(token);
  yToken.set(TOKEN_SET_ID, token.setId);
  return yToken;
}

/**
 * Move a flat record: membership and path are two property writes on the
 * same record, each written only when it changes — never a delete + insert.
 */
export function patchFlatTokenLocation(
  yToken: Y.Map<unknown>,
  setId: string,
  path: string,
): void {
  if (yToken.get(TOKEN_SET_ID) !== setId) yToken.set(TOKEN_SET_ID, setId);
  if (yToken.get(TOKEN_PATH) !== path) yToken.set(TOKEN_PATH, path);
}

/**
 * Patch an existing token Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
export function patchTokenFields(
  yMap: Y.Map<unknown>,
  v: PreparedPersistedTokenRecord,
): void {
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
  statuses: readonly TokenThemeSetConfig[],
): Array<{ readonly tokenSetId: string; readonly status: TokenSetStatus }> {
  return statuses.map(({ setId, status }) => ({ tokenSetId: setId, status }));
}

export function buildTokenThemeYMap(tokenTheme: TokenTheme): Y.Map<unknown> {
  const yTokenTheme = new Y.Map<unknown>();
  yTokenTheme.set(SYS_ID, tokenTheme.id);
  yTokenTheme.set(SYS_NAME, tokenTheme.name);
  yTokenTheme.set(SYS_VERSION, 1);
  yTokenTheme.set(TOKEN_THEME_GROUP_ID, tokenTheme.groupId);
  yTokenTheme.set(
    TOKEN_THEME_SET_STATUSES,
    deepClone(encodeTokenSetStatuses(tokenTheme.sets)),
  );
  return yTokenTheme;
}

export function buildTokenThemeGroupYMap(
  group: TokenThemeGroup,
): Y.Map<unknown> {
  const yGroup = new Y.Map<unknown>();
  yGroup.set(SYS_ID, group.id);
  yGroup.set(SYS_NAME, group.name);
  yGroup.set(SYS_VERSION, 1);
  yGroup.set(TOKEN_THEME_GROUP_THEME_IDS, [...group.themeIds]);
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

export function syncStringMap(
  target: Y.Map<string>,
  source: ReadonlyMap<string, string>,
): void {
  for (const key of [...target.keys()]) {
    if (!source.has(key)) target.delete(key);
  }
  for (const [key, value] of source) {
    if (target.get(key) !== value) target.set(key, value);
  }
}
