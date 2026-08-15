/**
 * Variable-record WRITE path — the write-mirror of `variables/shadow.ts`'s read
 * path. Pure functions that serialize a prepared record / entity into its
 * backing Y.Map (the mirror of `rebuildVariable` / `rebuildModeShadow` /
 * `rebuildCollectionShadow`), plus the two per-map reconcilers that diff a POJO
 * map into a Y.Map.
 *
 * Everything here takes the target Y types + data as arguments and holds no
 * store state.
 */

import * as Y from 'yjs';
import { deepClone } from '../utils/clone';
import { shallowEqual } from '../utils/equality';
import type { ModeSetConfig, SetStatus, VariableCollection, VariableMode } from './types';
import type { PreparedPersistedVariableRecord } from './persistedVariable';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SYS_ID,
  SYS_NAME,
  SYS_VERSION,
  VAR_DESCRIPTION,
  VAR_PATH,
  VAR_TYPE,
  VAR_VALUE,
} from './keys';

export function buildVariableYMap(variable: PreparedPersistedVariableRecord): Y.Map<unknown> {
  const yVar = new Y.Map<unknown>();
  yVar.set(VAR_PATH, variable.path);
  yVar.set(VAR_TYPE, variable.type);
  if (variable.description !== undefined) yVar.set(VAR_DESCRIPTION, variable.description);
  yVar.set(VAR_VALUE, variable.value);
  return yVar;
}

/**
 * Patch an existing variable Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
export function patchVariableFields(yMap: Y.Map<unknown>, v: PreparedPersistedVariableRecord): void {
  if (yMap.get(VAR_PATH) !== v.path) yMap.set(VAR_PATH, v.path);
  if (yMap.get(VAR_TYPE) !== v.type) yMap.set(VAR_TYPE, v.type);
  if (!shallowEqual(yMap.get(VAR_VALUE), v.value)) {
    yMap.set(VAR_VALUE, v.value);
  }
  if (yMap.get(VAR_DESCRIPTION) !== v.description) {
    if (v.description === undefined) yMap.delete(VAR_DESCRIPTION);
    else yMap.set(VAR_DESCRIPTION, v.description);
  }
}

type PersistedTokenSetStatus = 'enabled' | 'reference-only' | 'disabled';

export function encodePersistedSetStatus(status: SetStatus): PersistedTokenSetStatus {
  return status === 'source' ? 'reference-only' : status;
}

export function decodePersistedSetStatus(status: unknown): SetStatus | undefined {
  if (status === 'reference-only') return 'source';
  if (status === 'enabled' || status === 'disabled') return status;
  return undefined;
}

export function encodeTokenSetStatuses(
  statuses: readonly ModeSetConfig[],
): Array<{ readonly tokenSetId: string; readonly status: PersistedTokenSetStatus }> {
  return statuses.map(({ setId, status }) => ({
    tokenSetId: setId,
    status: encodePersistedSetStatus(status),
  }));
}

export function buildModeYMap(mode: VariableMode): Y.Map<unknown> {
  const yMode = new Y.Map<unknown>();
  yMode.set(SYS_ID, mode.id);
  yMode.set(SYS_NAME, mode.name);
  yMode.set(SYS_VERSION, 1);
  yMode.set(MODE_GROUP, mode.group);
  yMode.set(MODE_SELECTED_SETS, deepClone(encodeTokenSetStatuses(mode.selectedSets)));
  return yMode;
}

export function buildCollectionYMap(collection: VariableCollection): Y.Map<unknown> {
  const yCollection = new Y.Map<unknown>();
  yCollection.set(SYS_ID, collection.id);
  yCollection.set(SYS_NAME, collection.name);
  yCollection.set(SYS_VERSION, 1);
  yCollection.set(COLLECTION_MODE_IDS, [...collection.modeIds]);
  return yCollection;
}

/**
 * Reconcile `ySetStatuses` to exactly `next`: prune entries that no longer
 * appear, then upsert the rest. Idempotent writes to unchanged keys are
 * cheap — Y.Map compares values.
 */
export function writeSetStatuses(
  ySetStatuses: Y.Map<string>,
  next: ReadonlyMap<string, SetStatus>,
): void {
  const keep = new Set(next.keys());
  ySetStatuses.forEach((_v, k) => {
    if (!keep.has(k)) ySetStatuses.delete(k);
  });
  for (const [k, v] of next) {
    const persisted = encodePersistedSetStatus(v);
    if (ySetStatuses.get(k) !== persisted) ySetStatuses.set(k, persisted);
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
