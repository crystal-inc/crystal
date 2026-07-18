/**
 * Y.Map keys for the `sets`, `modes`, `collections` top-level maps.
 *
 * Sets hold `sys:*` identity plus a nested `variables: Y.Map<variableId, Y.Map>`.
 * Modes and collections are flat records with plain-JSON fields (status,
 * selectedSets, modeIds). Spec §3.7.
 */

export const SYS_ID = 'sys:id';
export const SYS_NAME = 'sys:name';
export const SYS_VERSION = 'sys:version';
export const SYS_INDEX = 'sys:index';

// --- Set ---

export const SET_VARIABLES = 'variables';

// --- Variable (inside a set's `variables` map, keyed by stable VariableId) ---

export const VAR_PATH = 'path';
export const VAR_TYPE = 'type';
export const VAR_DESCRIPTION = 'description';
export const VAR_SCOPES = 'scopes';
export const VAR_VALUE = 'value';

// --- Mode ---

export const MODE_GROUP = 'group';
export const MODE_SELECTED_SETS = 'selectedSets';

// --- Collection ---

export const COLLECTION_MODE_IDS = 'modeIds';
