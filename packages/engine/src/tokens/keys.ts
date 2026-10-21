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

/**
 * LEGACY nested token map inside a Token Set record. Still read (documents
 * written before tokens became flat entities keep their tokens here) and
 * still written as an EMPTY map on every new Set, so the Set record keeps the
 * exact shape older readers require. No token is ever CREATED under it any
 * more: a nested token is read, patched in place, or deleted — and a move
 * converts it into a flat record (see `TOKENS_ROOT`).
 */
export const SET_TOKENS = 'tokens';

// --- Flat tokens root ---

/**
 * Top-level root holding every token as a flat entity:
 * `TokenId → Y.Map { setId, path, type, value, description? }`. Set
 * membership is the `setId` PROPERTY, so moving a token between Sets is one
 * property write rather than a delete in one Set plus an insert in another —
 * concurrent moves of the same token converge on exactly one Set instead of
 * producing a `TokenLocationConflict`.
 */
export const TOKENS_ROOT = 'tokens';
export const TOKEN_SET_ID = 'setId';

// --- Token fields (a flat record, or a legacy nested record keyed by stable TokenId) ---

export const TOKEN_PATH = 'path';
export const TOKEN_TYPE = 'type';
export const TOKEN_DESCRIPTION = 'description';
export const TOKEN_VALUE = 'value';

// --- Token Theme ---

export const TOKEN_THEME_GROUP_ID = 'themeGroupId';
export const TOKEN_THEME_SET_STATUSES = 'tokenSetStatuses';

// --- Collection ---

export const TOKEN_THEME_GROUP_THEME_IDS = 'themeIds';
