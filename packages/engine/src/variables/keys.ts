/**
 * Y.Map keys for the canonical `tokenSets`, `themes`, and `themeGroups` roots.
 *
 * Runtime VariableStore terminology is adapted at this persistence boundary;
 * no legacy Variable / Mode / Collection key is written or accepted.
 */

export const SYS_ID = 'sys:id';
export const SYS_NAME = 'sys:name';
export const SYS_VERSION = 'sys:version';
export const SYS_INDEX = 'sys:index';

// --- Set ---

export const SET_VARIABLES = 'tokens';

// --- Token (inside a Token Set's `tokens` map, keyed by stable TokenId) ---

export const VAR_PATH = 'path';
export const VAR_TYPE = 'type';
export const VAR_DESCRIPTION = 'description';
export const VAR_VALUE = 'value';

// --- Mode ---

export const MODE_GROUP = 'themeGroupName';
export const MODE_SELECTED_SETS = 'tokenSetStatuses';

// --- Collection ---

export const COLLECTION_MODE_IDS = 'themeIds';
