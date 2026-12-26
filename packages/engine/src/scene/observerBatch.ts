/**
 * Observer-pipeline phase 1: classify raw Yjs events into a unified
 * `ObserverBatch`. Pure: reads the nodes map + the current shadow snapshot and
 * returns a batch; it never mutates any state. Split out of `SceneGraph` so the
 * observer orchestrator (which applies the batch across the collaborators) stays
 * readable. See `SceneGraph.handleObserver` for the five-phase pipeline.
 */

import * as Y from 'yjs';
import type { BaseNode, NodeComponents } from '../nodes/types';
import type { SceneChangeFact, SceneCollectionKey } from './changeFacts';
import {
  EFFECTS,
  FILLS,
  STROKES,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_PLACEMENT,
  SYS_TYPE,
  TEXT_BODY,
  TEXT_DOC,
  TRANSFORM_X,
  TRANSFORM_Y,
  componentPrefixOf,
} from './keys';
import { readHierarchyParent } from './hierarchyPlacement';
import { isSoleUnpublishedTransaction } from '../crdt/yjsTransactions';
import type { TextBodyEventEffect } from './textBodyEvents';

const COLLECTIONS: ReadonlyMap<string, SceneCollectionKey> = new Map([
  [FILLS, 'fills'],
  [STROKES, 'strokes'],
  [EFFECTS, 'effects'],
]);

/** The composite placement and the legacy parent/index pair written beside it. */
function isPlacementKey(key: string): boolean {
  return key === SYS_PLACEMENT || key === SYS_PARENT_ID || key === SYS_INDEX;
}

/**
 * Name one node-level stored key in the semantic vocabulary. `replaced` says
 * whether the stored value was set/removed as a whole (a top-level key change)
 * or edited in place (an event nested under that key).
 */
function propertyFact(
  nodeId: string,
  key: string,
  replaced: boolean,
): SceneChangeFact {
  const collection = COLLECTIONS.get(key);
  if (collection) return { kind: 'collection', nodeId, collection, replaced };
  if (key === TEXT_DOC || key === TEXT_BODY)
    return { kind: 'textBody', nodeId, replaced, content: false, formats: [] };
  const component = componentPrefixOf(key);
  if (component === null)
    return {
      kind: 'meta',
      nodeId,
      field: key === SYS_NAME ? 'name' : key === SYS_TYPE ? 'type' : 'other',
    };
  const colon = key.indexOf(':');
  return {
    kind: 'field',
    nodeId,
    component,
    // `<component>:<field>`; a bare key is the whole component value.
    field: colon === -1 ? null : key.slice(colon + 1),
    replaced,
  };
}

/**
 * Is this batch the whole of one local transaction? Local setters append
 * winning map values. Remote conflict losers and queued writes can have
 * changed names without matching net key changes.
 */
function isExclusiveLocalPublication(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
): boolean {
  const transaction = events[0]?.transaction;
  return (
    transaction?.local === true &&
    isSoleUnpublishedTransaction(transaction.doc, transaction) &&
    events.every((event) => event.transaction === transaction)
  );
}

/**
 * The names a direct coordinate write changed, or `null` when only the net
 * key actions can say. Only direct, local, still-present coordinate writes
 * (`exclusive`: see {@link isExclusiveLocalPublication}) are named by what they
 * touched; for those Yjs would compute the same names, by decoding the
 * previous value of every key.
 */
function directPositionKeys(
  event: Y.YEvent<Y.AbstractType<unknown>>,
  yNodes: Y.Map<Y.Map<unknown>>,
  exclusive: boolean,
): ReadonlySet<string> | null {
  if (
    !exclusive ||
    !(event instanceof Y.YMapEvent) ||
    event.path.length !== 1 ||
    event.target !== yNodes.get(String(event.path[0]))
  )
    return null;
  const { keysChanged } = event;
  const named =
    Number(keysChanged.has(TRANSFORM_X)) + Number(keysChanged.has(TRANSFORM_Y));
  return named > 0 &&
    keysChanged.size === named &&
    event.target.has(TRANSFORM_X) &&
    event.target.has(TRANSFORM_Y)
    ? keysChanged
    : null;
}

/**
 * Translate one observer batch's raw Yjs events into the engine's semantic
 * change facts (see `./changeFacts`). Snapshot before shadow rebuilding, hooks
 * or subscriber dispatch; never copies values or content.
 */
export function copyChangeFacts(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
  /** What a node's body document did since its last publication (`null`:
   * unknown, reported as a content change). */
  textBodyEffect: (nodeId: string) => TextBodyEventEffect | null = () => null,
): readonly SceneChangeFact[] {
  const facts: SceneChangeFact[] = [];
  const reportedBodies = new Set<string>();
  const exclusive = isExclusiveLocalPublication(events);
  for (const event of events) {
    if (event.target === yNodes) {
      for (const [nodeId, change] of event.keys)
        facts.push({
          kind: 'node',
          nodeId,
          change:
            change.action === 'add'
              ? 'added'
              : change.action === 'delete'
                ? 'removed'
                : 'replaced',
        });
      continue;
    }
    const nodeId = String(event.path[0]);
    const positionKeys = directPositionKeys(event, yNodes, exclusive);
    if (positionKeys !== null) {
      for (const key of positionKeys)
        facts.push({
          kind: 'field',
          nodeId,
          component: 'transform',
          field: key === TRANSFORM_X ? 'x' : 'y',
          replaced: true,
        });
      continue;
    }
    const nested = event.path.length > 1;
    const owner = nested ? String(event.path[1]) : null;
    const keys = [...event.keys.keys()];
    if (owner === null) {
      // Direct node keys: one fact per named property, in write order. The
      // placement keys (the composite and the legacy parent/index pair the
      // transition still writes beside it) fold into ONE placement fact.
      let placed = false;
      for (const key of keys) {
        if (isPlacementKey(key)) {
          if (placed) continue;
          placed = true;
          facts.push({
            kind: 'placement',
            nodeId,
            parent: keys.some((k) => isPlacementKey(k) && k !== SYS_INDEX),
            order: keys.some((k) => isPlacementKey(k) && k !== SYS_PARENT_ID),
          });
          continue;
        }
        facts.push(propertyFact(nodeId, key, true));
      }
    } else if (owner === TEXT_BODY) {
      // The carrier only logs a body document's updates; the body's own
      // events say what the edit did, as a nested body's events would.
      if (reportedBodies.has(nodeId)) continue;
      reportedBodies.add(nodeId);
      const effect = textBodyEffect(nodeId);
      facts.push({
        kind: 'textBody',
        nodeId,
        replaced: false,
        content: effect === null || effect.content,
        formats: effect === null ? [] : [...effect.formats],
      });
      continue;
    } else if (keys.length) {
      const fact = propertyFact(nodeId, owner, false);
      facts.push(
        fact.kind === 'textBody'
          ? // Element attributes of the body (paragraph / list attributes).
            { ...fact, formats: keys }
          : fact,
      );
    }
    // A map has no sequence content: its keys said everything.
    if (event instanceof Y.YMapEvent) continue;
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
    if (owner !== null && (inserted || deleted || formatKeys.size)) {
      const fact = propertyFact(nodeId, owner, false);
      facts.push(
        fact.kind === 'textBody'
          ? {
              ...fact,
              content: inserted > 0 || deleted > 0,
              formats: [...formatKeys],
            }
          : fact,
      );
    }
  }
  return facts;
}

export type NodeOp = 'added' | 'removed' | 'recreated' | 'touched';

interface ObserverNodeChange {
  op: NodeOp;
  /** All wire edits on this existing node were direct placement writes. */
  placementOnly?: boolean;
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

/**
 * Classify raw Yjs events into a unified `ObserverBatch`. Each node key that
 * appeared in the top-map changes gets a single `NodeOp`:
 *   - 'added': add on top-map
 *   - 'removed': delete on top-map
 *   - 'recreated': Yjs `update` action (delete+set same key in one txn)
 *   - 'touched': nested event only, no top-map entry
 */
export function scanEvents(
  events: Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
  shadow: ReadonlyMap<string, BaseNode>,
): ObserverBatch {
  // Sort so the top-map classification runs before nested touches (required
  // to distinguish 'recreated' from 'touched'). Skip the allocation when
  // there's only one event (common on single-key writes).
  const sorted =
    events.length > 1
      ? [...events].sort((a, b) => a.path.length - b.path.length)
      : events;
  const nodeChanges: ObserverBatch['nodeChanges'] = new Map();
  let touchedCount = 0;
  const fullUpdateNodes = new Set<string>();

  const parentChanges = new Set<string>();
  const reparented = new Map<
    string,
    { previousParentId: string | null; parentId: string | null }
  >();
  const parentsWithReorder = new Set<string | null>();
  const parentsAffected = new Set<string | null>();
  let transformOnly = true;
  const exclusive = isExclusiveLocalPublication(events);

  for (const event of sorted) {
    if (event.target === yNodes) {
      // Structural classification needs actions; nested touches need names only.
      const keyChanges = event.keys;
      transformOnly = false;
      for (const [key, change] of keyChanges) {
        fullUpdateNodes.add(key);
        if (change.action === 'add') {
          nodeChanges.set(key, {
            op: 'added',
            touched: undefined,
            positionOnly: undefined,
          });
          // New parent: read from the freshly-set yNode (shadow isn't
          // populated yet; that happens in Phase 1).
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (readHierarchyParent(yNode) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'update') {
          // Y.Map reports delete+set of the same key in one txn as `update`.
          nodeChanges.set(key, {
            op: 'recreated',
            touched: undefined,
            positionOnly: undefined,
          });
          // Old parent: pre-batch shadow still holds it.
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
          // New parent: freshly-set yNode.
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (readHierarchyParent(yNode) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'delete') {
          nodeChanges.set(key, {
            op: 'removed',
            touched: undefined,
            positionOnly: undefined,
          });
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
        }
      }
      continue;
    }

    const nodeId = String(event.path[0]);
    const positionKeys = directPositionKeys(event, yNodes, exclusive);
    const keyChanges = positionKeys === null ? event.keys : null;
    const changedKeys = positionKeys ?? keyChanges!.keys();
    const change = nodeChanges.get(nodeId);
    const op = change?.op;
    // Pure removal: nested events are meaningless once the node is gone.
    // Recreation keeps them: the fresh Y.Map's nested events carry component
    // data the top-level `rebuildShadow(yNode)` already captures, but we
    // still want to collect touched prefixes/parent-ordering hints.
    if (op === 'removed') continue;

    const prefixes = change?.touched ?? new Set<keyof NodeComponents>();
    let placementOnly =
      (!change || change.placementOnly === true) &&
      event.path.length === 1 &&
      keyChanges !== null &&
      keyChanges.size > 0;
    if (keyChanges?.size === 0) transformOnly = false;
    const nestedComponent =
      event.path.length >= 2 ? componentPrefixOf(String(event.path[1])) : null;
    if (event.path.length >= 2 && nestedComponent === null)
      fullUpdateNodes.add(nodeId);
    let positionOnly = change?.positionOnly;
    if (nestedComponent === 'transform') {
      // Only direct canonical transform:x/y writes certify translation.
      // Nested cell edits can change any geometry field, even alongside x/y
      // or with no net map-key changes. Precision must remain monotone.
      positionOnly = false;
    }
    for (const key of changedKeys) {
      if (placementOnly && !isPlacementKey(key)) placementOnly = false;
      const positionKey = key === TRANSFORM_X || key === TRANSFORM_Y;
      const component = positionKey ? 'transform' : componentPrefixOf(key);
      if (event.path.length < 2 && component === null)
        fullUpdateNodes.add(nodeId);
      if (
        (event.path.length >= 2 ? nestedComponent : component) !== 'transform'
      ) {
        transformOnly = false;
      }
      if (positionKey || key.startsWith('transform:')) {
        positionOnly = (positionOnly ?? true) && positionKey;
      }
      if (key === SYS_PARENT_ID || key === SYS_INDEX) {
        parentChanges.add(nodeId);
        // Old parent: pre-batch shadow. New parent: freshly-written yNode.
        const oldParent = shadow.get(nodeId)?.parentId ?? null;
        parentsAffected.add(oldParent);
        const yNode = yNodes.get(nodeId);
        const parentId =
          (readHierarchyParent(yNode) as string | null | undefined) ?? null;
        parentsAffected.add(parentId);
        if (key === SYS_PARENT_ID && oldParent !== parentId) {
          reparented.set(nodeId, {
            previousParentId: oldParent,
            parentId,
          });
        }
      }
      if (key === SYS_INDEX) {
        // Track the parent whose child ordering is affected. The shadow
        // still holds the pre-batch parentId (rebuild runs below), which
        // is exactly the parent whose sorted-children list is stale.
        parentsWithReorder.add(shadow.get(nodeId)?.parentId ?? null);
      }
      if (component) prefixes.add(component);
    }
    if (event.path.length >= 2) {
      const p = componentPrefixOf(String(event.path[1]));
      if (p) prefixes.add(p);
    }
    // Update one row after the complete event; no separate per-field maps.
    if (change?.touched === undefined) touchedCount++;
    if (change) {
      change.placementOnly = placementOnly;
      change.touched = prefixes;
      change.positionOnly = positionOnly;
    } else {
      nodeChanges.set(nodeId, {
        op: 'touched',
        placementOnly,
        touched: prefixes,
        positionOnly,
      });
    }
  }

  return {
    transformOnly: transformOnly && nodeChanges.size > 0,
    nodeChanges,
    touchedCount,
    fullUpdateNodes,

    parentChanges,
    reparented,
    parentsWithReorder,
    parentsAffected,
    empty: nodeChanges.size === 0 && touchedCount === 0,
  };
}
