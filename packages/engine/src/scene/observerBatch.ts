/**
 * Observer-pipeline phase 1. The common classifier owns one private record per
 * changed node. SceneGraph consumes that journal directly; scanEvents publishes
 * a detached legacy Map/Set snapshot for standalone callers.
 */

import * as Y from 'yjs';
import type { BaseNode, NodeComponents } from '../nodes/types';
import {
  SYS_INDEX,
  SYS_PARENT_ID,
  TRANSFORM_X,
  TRANSFORM_Y,
  componentPrefixOf,
} from './keys';

/** Copied synchronous provenance; consumers classify origin before retaining causes. */
export interface SceneGraphTransactionSource {
  readonly local: boolean;
  readonly origin: unknown;
}

export type SceneGraphWriteFact =
  | {
      readonly kind: 'map';
      readonly nodeId: string;
      readonly path: readonly (string | number)[];
      readonly keys: readonly {
        readonly key: string;
        readonly action: 'add' | 'update' | 'delete';
      }[];
    }
  | {
      readonly kind: 'node';
      readonly nodeId: string;
      readonly action: 'add' | 'update' | 'delete';
    }
  | {
      readonly kind: 'sequence';
      readonly nodeId: string;
      readonly path: readonly (string | number)[];
      readonly inserted: number;
      readonly deleted: number;
      readonly formatKeys: readonly string[];
    };

function hasExclusiveLocalPublication(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
): boolean {
  const transaction = events[0]?.transaction;
  const cleanups = transaction?.doc._transactionCleanups;
  return (
    transaction?.local === true &&
    cleanups?.length === 1 &&
    cleanups[0] === transaction &&
    events.every((event) => event.transaction === transaction)
  );
}

/** The same surviving-update branch as YEvent.keys, without collecting old
 * content that detached action facts never retain. Other actions use Yjs. */
function copySurvivingMapUpdates(
  event: Y.YMapEvent<unknown>,
): { readonly key: string; readonly action: 'update' }[] | null {
  const keys: { key: string; action: 'update' }[] = [];
  for (const key of event.keysChanged) {
    const current = event.target._map.get(key);
    if (!current || !event.adds(current) || event.deletes(current)) return null;
    let previous = current.left;
    while (previous !== null && event.adds(previous)) previous = previous.left;
    if (previous === null || !event.deletes(previous)) return null;
    keys.push({ key, action: 'update' });
  }
  return keys;
}

/** Snapshot before shadow rebuilding, hooks or subscriber dispatch. Never copy content. */
export function copyWriteFacts(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
): readonly SceneGraphWriteFact[] {
  const facts: SceneGraphWriteFact[] = [];
  const exclusive = hasExclusiveLocalPublication(events);
  for (const event of events) {
    if (event.target === yNodes) {
      for (const [nodeId, change] of event.changes.keys)
        facts.push({ kind: 'node', nodeId, action: change.action });
      continue;
    }
    const nodeId = String(event.path[0]);
    const path = event.path.slice(1);
    const updates =
      exclusive &&
      event instanceof Y.YMapEvent &&
      path.length === 0 &&
      event.target === yNodes.get(nodeId)
        ? copySurvivingMapUpdates(event)
        : null;
    if (updates !== null) {
      if (updates.length)
        facts.push({ kind: 'map', nodeId, path, keys: updates });
      continue;
    }
    const keys = [...event.changes.keys].map(([key, change]) => ({
      key,
      action: change.action,
    }));
    if (keys.length) facts.push({ kind: 'map', nodeId, path, keys });
    let inserted = 0;
    let deleted = 0;
    const formatKeys = new Set<string>();
    const delta =
      event instanceof Y.YTextEvent ? event.delta : event.changes.delta;
    for (const part of delta) {
      if (part.insert !== undefined)
        inserted +=
          typeof part.insert === 'string' || Array.isArray(part.insert)
            ? part.insert.length
            : 1;
      deleted += part.delete ?? 0;
      // Only effective retained formatting changes are inputs; cleanup-only
      // events have no delta attributes, and null attributes include removals.
      if (
        (part.retain || part.insert !== undefined) &&
        'attributes' in part &&
        part.attributes
      )
        for (const key of Object.keys(part.attributes)) formatKeys.add(key);
    }
    if (inserted || deleted || formatKeys.size)
      facts.push({
        kind: 'sequence',
        nodeId,
        path,
        inserted,
        deleted,
        formatKeys: [...formatKeys],
      });
  }
  return facts;
}

export type NodeOp = 'added' | 'removed' | 'recreated' | 'touched';

interface ObserverNodeChange {
  op: NodeOp;
  touched: Set<keyof NodeComponents> | undefined;
  /** True only if every touched transform field was a direct x/y write. */
  positionOnly: boolean | undefined;
}

export interface ObserverBatch {
  /** Every changed wire key belongs to transform, with no node replacement. */
  readonly transformOnly: boolean;
  readonly nodeChanges: Map<string, ObserverNodeChange>;
  readonly touchedCount: number;
  /** Structural or unclassified node fields require a full consumer update. */
  readonly fullUpdateNodes: ReadonlySet<string>;
  readonly parentChanges: Set<string>;
  readonly reparented: Map<
    string,
    {
      readonly previousParentId: string | null;
      readonly parentId: string | null;
    }
  >;
  readonly parentsWithReorder: Set<string | null>;
  readonly parentsAffected: Set<string | null>;
  readonly empty: boolean;
}

// A private immutable marker preserves a present-but-empty touched shape.
const EMPTY_TOUCHED = Symbol('empty-observer-components');

/** A Set is used only for at least two distinct component prefixes. */
export type ObserverTouchedComponents =
  | keyof NodeComponents
  | typeof EMPTY_TOUCHED
  | Set<keyof NodeComponents>;

/** Private to the publication owner; never passed to hooks/readers/subscribers. */
export interface ObserverRow {
  readonly id: string;
  op: NodeOp;
  touched: ObserverTouchedComponents | undefined;
  positionOnly: boolean | undefined;
  fullUpdate: boolean;
  parentChanged: boolean;
  reparentQueued: boolean;
  previousParentId: string | null;
  parentId: string | null;
}

export interface ObserverJournal {
  readonly transformOnly: boolean;
  readonly rowsById: Map<string, ObserverRow>;
  readonly touchedCount: number;
  readonly fullUpdateCount: number;
  /** Only the standalone adapter asks the classifier to capture this order. */
  readonly fullUpdateRows: readonly ObserverRow[] | undefined;
  readonly parentRows: ObserverRow[];
  readonly reparentRows: ObserverRow[];
  readonly parentsWithReorder: Set<string | null>;
  readonly parentsAffected: Set<string | null>;
  readonly empty: boolean;
}

function createRow(id: string, op: NodeOp): ObserverRow {
  return {
    id,
    op,
    touched: undefined,
    positionOnly: undefined,
    fullUpdate: false,
    parentChanged: false,
    reparentQueued: false,
    previousParentId: null,
    parentId: null,
  };
}

function appendTouched(
  prefixes: ObserverTouchedComponents,
  prefix: keyof NodeComponents,
): ObserverTouchedComponents {
  if (prefixes === EMPTY_TOUCHED) return prefix;
  if (typeof prefixes === 'string')
    return prefixes === prefix ? prefixes : new Set([prefixes, prefix]);
  prefixes.add(prefix);
  return prefixes;
}

/** Equivalent to Map.set: overwrite endpoints while retaining first insertion. */
export function queueObserverReparent(
  journal: Pick<ObserverJournal, 'reparentRows'>,
  row: ObserverRow,
  previousParentId: string | null,
  parentId: string | null,
): void {
  row.previousParentId = previousParentId;
  row.parentId = parentId;
  if (!row.reparentQueued) {
    row.reparentQueued = true;
    journal.reparentRows.push(row);
  }
}

/** Canonical forest projection may move a node absent from raw Yjs events. */
export function queueProjectedObserverReparent(
  journal: ObserverJournal,
  id: string,
  previousParentId: string | null,
  parentId: string | null,
): void {
  const row = journal.rowsById.get(id) ?? createRow(id, 'touched');
  if (!row.parentChanged) {
    row.parentChanged = true;
    journal.parentRows.push(row);
  }
  queueObserverReparent(journal, row, previousParentId, parentId);
}

/**
 * One classifier for native publication and the public legacy adapter. All
 * Yjs/borrowed-shadow reads retain the original expression order and count.
 * The complete scan still precedes every shadow decoder and lifecycle hook.
 */
export function scanObserverJournal(
  events: Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
  shadow: ReadonlyMap<string, BaseNode>,
  capturePublicOrder = false,
): ObserverJournal {
  const sorted =
    events.length > 1
      ? [...events].sort((a, b) => a.path.length - b.path.length)
      : events;
  const rowsById = new Map<string, ObserverRow>();
  let touchedCount = 0;
  let fullUpdateCount = 0;
  const fullUpdateRows: ObserverRow[] | undefined = capturePublicOrder
    ? []
    : undefined;
  const parentRows: ObserverRow[] = [];
  const reparentRows: ObserverRow[] = [];
  const reparentOrder = { reparentRows };
  const parentsWithReorder = new Set<string | null>();
  const parentsAffected = new Set<string | null>();
  // Native Yjs has three known actions. Retain legacy behavior if a standalone
  // caller supplies an unrecognized action without classifying a node change.
  let unclassifiedRows: Map<string, ObserverRow> | undefined;
  let transformOnly = true;
  const exclusiveLocalPublication = hasExclusiveLocalPublication(events);

  const markFull = (row: ObserverRow): void => {
    if (row.fullUpdate) return;
    row.fullUpdate = true;
    fullUpdateCount += 1;
    fullUpdateRows?.push(row);
  };

  for (const event of sorted) {
    if (event.target === yNodes) {
      const keyChanges = event.keys;
      transformOnly = false;
      for (const [key, change] of keyChanges) {
        const row =
          rowsById.get(key) ??
          unclassifiedRows?.get(key) ??
          createRow(key, 'touched');
        markFull(row);
        if (change.action === 'add') {
          row.op = 'added';
          row.touched = undefined;
          row.positionOnly = undefined;
          rowsById.set(key, row);
          unclassifiedRows?.delete(key);
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'update') {
          row.op = 'recreated';
          row.touched = undefined;
          row.positionOnly = undefined;
          rowsById.set(key, row);
          unclassifiedRows?.delete(key);
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'delete') {
          row.op = 'removed';
          row.touched = undefined;
          row.positionOnly = undefined;
          rowsById.set(key, row);
          unclassifiedRows?.delete(key);
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
        } else if (!rowsById.has(key)) {
          (unclassifiedRows ??= new Map()).set(key, row);
        }
      }
      continue;
    }

    const nodeId = String(event.path[0]);
    const directSurvivingKeys =
      exclusiveLocalPublication &&
      event instanceof Y.YMapEvent &&
      event.path.length === 1 &&
      event.target === yNodes.get(nodeId) &&
      event.keysChanged.size > 0
        ? survivingMapKeys(event)
        : null;
    const keyChanges = directSurvivingKeys === null ? event.keys : null;
    const changedKeys = directSurvivingKeys ?? keyChanges!.keys();
    const change = rowsById.get(nodeId);
    const op = change?.op;
    if (op === 'removed') continue;

    const row =
      change ?? unclassifiedRows?.get(nodeId) ?? createRow(nodeId, 'touched');
    let prefixes = change?.touched ?? EMPTY_TOUCHED;
    if (keyChanges?.size === 0) transformOnly = false;
    const nestedComponent =
      event.path.length >= 2 ? componentPrefixOf(String(event.path[1])) : null;
    if (event.path.length >= 2 && nestedComponent === null) markFull(row);
    let positionOnly = change?.positionOnly;
    if (nestedComponent === 'transform') positionOnly = false;
    for (const key of changedKeys) {
      const positionKey = key === TRANSFORM_X || key === TRANSFORM_Y;
      const component = positionKey ? 'transform' : componentPrefixOf(key);
      if (event.path.length < 2 && component === null) markFull(row);
      if (
        (event.path.length >= 2 ? nestedComponent : component) !== 'transform'
      ) {
        transformOnly = false;
      }
      if (positionKey || key.startsWith('transform:')) {
        positionOnly = (positionOnly ?? true) && positionKey;
      }
      if (key === SYS_PARENT_ID || key === SYS_INDEX) {
        if (!row.parentChanged) {
          row.parentChanged = true;
          parentRows.push(row);
        }
        const oldParent = shadow.get(nodeId)?.parentId ?? null;
        parentsAffected.add(oldParent);
        const yNode = yNodes.get(nodeId);
        const parentId =
          (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null;
        parentsAffected.add(parentId);
        if (key === SYS_PARENT_ID && oldParent !== parentId) {
          queueObserverReparent(reparentOrder, row, oldParent, parentId);
        }
      }
      if (key === SYS_INDEX) {
        parentsWithReorder.add(shadow.get(nodeId)?.parentId ?? null);
      }
      if (component) prefixes = appendTouched(prefixes, component);
    }
    if (event.path.length >= 2) {
      const p = componentPrefixOf(String(event.path[1]));
      if (p) prefixes = appendTouched(prefixes, p);
    }
    if (change?.touched === undefined) touchedCount++;
    row.touched = prefixes;
    row.positionOnly = positionOnly;
    if (!change) {
      rowsById.set(nodeId, row);
      unclassifiedRows?.delete(nodeId);
    }
  }

  return {
    transformOnly: transformOnly && rowsById.size > 0,
    rowsById,
    touchedCount,
    fullUpdateCount,
    fullUpdateRows,
    parentRows,
    reparentRows,
    parentsWithReorder,
    parentsAffected,
    empty: rowsById.size === 0 && touchedCount === 0,
  };
}

/** Publish detached legacy row shapes and all independent insertion orders. */
export function scanEvents(
  events: Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
  shadow: ReadonlyMap<string, BaseNode>,
): ObserverBatch {
  const journal = scanObserverJournal(events, yNodes, shadow, true);
  const nodeChanges: ObserverBatch['nodeChanges'] = new Map();
  for (const [id, row] of journal.rowsById) {
    nodeChanges.set(id, {
      op: row.op,
      touched:
        row.touched === undefined
          ? undefined
          : typeof row.touched === 'string'
            ? new Set([row.touched])
            : typeof row.touched === 'symbol'
              ? new Set<keyof NodeComponents>()
              : new Set(row.touched),
      positionOnly: row.positionOnly,
    });
  }
  const fullUpdateNodes = new Set<string>();
  for (const row of journal.fullUpdateRows ?? []) fullUpdateNodes.add(row.id);
  const parentChanges = new Set<string>();
  for (const row of journal.parentRows) parentChanges.add(row.id);
  const reparented: ObserverBatch['reparented'] = new Map();
  for (const row of journal.reparentRows) {
    reparented.set(row.id, {
      previousParentId: row.previousParentId,
      parentId: row.parentId,
    });
  }
  return {
    transformOnly: journal.transformOnly,
    nodeChanges,
    touchedCount: journal.touchedCount,
    fullUpdateNodes,
    parentChanges,
    reparented,
    parentsWithReorder: journal.parentsWithReorder,
    parentsAffected: journal.parentsAffected,
    empty: journal.empty,
  };
}

function survivingMapKeys(
  event: Y.YMapEvent<unknown>,
): ReadonlySet<string> | null {
  for (const key of event.keysChanged) {
    if (!event.target.has(key)) return null;
  }
  return event.keysChanged;
}
