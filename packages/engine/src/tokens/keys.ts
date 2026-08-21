/**
 * Y.Map keys for the canonical `tokenSets`, `themes`, and `themeGroups` roots.
 *
 * These ARE the canonical names — no legacy Variable / Mode / Collection key
 * is written or accepted, and nothing is adapted on the way through.
 */

export const SYS_ID = 'sys:id';
export const SYS_NAME = 'sys:name';
export const SYS_VERSION = 'sys:version';
export const SYS_INDEX = 'sys:index';

// --- Set ---

export const SET_TOKENS = 'tokens';

// --- Token (inside a Token Set's `tokens` map, keyed by stable TokenId) ---

export const TOKEN_PATH = 'path';
export const TOKEN_TYPE = 'type';
export const TOKEN_DESCRIPTION = 'description';
export const TOKEN_VALUE = 'value';

// --- Token Theme ---

export const TOKEN_THEME_GROUP_ID = 'themeGroupId';
export const TOKEN_THEME_SET_STATUSES = 'tokenSetStatuses';

// --- Collection ---

export const TOKEN_THEME_GROUP_THEME_IDS = 'themeIds';
