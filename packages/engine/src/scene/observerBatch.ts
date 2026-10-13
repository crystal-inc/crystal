/**
 * Observer-pipeline phase 1 — classify raw Yjs events into a unified
 * `ObserverBatch`. Pure: reads the nodes map + the current shadow snapshot and
 * returns a batch; it never mutates any state. Split out of `SceneGraph` so the
 * observer orchestrator (which applies the batch across the collaborators) stays
 * readable. See `SceneGraph.handleObserver` for the five-phase pipeline.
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

/** Snapshot before shadow rebuilding, hooks or subscriber dispatch. Never copy content. */
export function copyWriteFacts(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
): readonly SceneGraphWriteFact[] {
  const facts: SceneGraphWriteFact[] = [];
  for (const event of events) {
    if (event.target === yNodes) {
      for (const [nodeId, change] of event.changes.keys)
        facts.push({ kind: 'node', nodeId, action: change.action });
      continue;
    }
    const nodeId = String(event.path[0]);
    const path = event.path.slice(1);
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

export interface ObserverBatch {
  /** Every changed wire key belongs to transform, with no node replacement. */
  readonly transformOnly: boolean;
  readonly nodeOps: Map<string, NodeOp>;
  readonly touched: Map<string, Set<keyof NodeComponents>>;
  /** True only when every transform key touched for this node was x or y. */
  readonly transformPositionOnly: Map<string, boolean>;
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
 *   - 'added'     — add on top-map
 *   - 'removed'   — delete on top-map
 *   - 'recreated' — Yjs `update` action (delete+set same key in one txn)
 *   - 'touched'   — nested event only, no top-map entry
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
  const nodeOps = new Map<string, NodeOp>();
  const touched = new Map<string, Set<keyof NodeComponents>>();
  const transformPositionOnly = new Map<string, boolean>();
  const parentChanges = new Set<string>();
  const reparented = new Map<
    string,
    { previousParentId: string | null; parentId: string | null }
  >();
  const parentsWithReorder = new Set<string | null>();
  const parentsAffected = new Set<string | null>();
  let transformOnly = true;

  for (const event of sorted) {
    if (event.target === yNodes) {
      transformOnly = false;
      for (const [key, change] of event.changes.keys) {
        if (change.action === 'add') {
          nodeOps.set(key, 'added');
          // New parent: read from the freshly-set yNode (shadow isn't
          // populated yet — that happens in Phase 1).
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'update') {
          // Y.Map reports delete+set of the same key in one txn as `update`.
          nodeOps.set(key, 'recreated');
          // Old parent: pre-batch shadow still holds it.
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
          // New parent: freshly-set yNode.
          const yNode = yNodes.get(key);
          parentsAffected.add(
            (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null,
          );
        } else if (change.action === 'delete') {
          nodeOps.set(key, 'removed');
          parentsAffected.add(shadow.get(key)?.parentId ?? null);
        }
      }
      continue;
    }

    const nodeId = String(event.path[0]);
    const op = nodeOps.get(nodeId);
    // Pure removal — nested events are meaningless once the node is gone.
    // Recreation keeps them: the fresh Y.Map's nested events carry component
    // data the top-level `rebuildShadow(yNode)` already captures, but we
    // still want to collect touched prefixes/parent-ordering hints.
    if (op === 'removed') continue;

    const prefixes = touched.get(nodeId) ?? new Set<keyof NodeComponents>();
    if (event.changes.keys.size === 0) transformOnly = false;
    const nestedComponent =
      event.path.length >= 2 ? componentPrefixOf(String(event.path[1])) : null;
    for (const key of event.changes.keys.keys()) {
      const component = componentPrefixOf(key);
      if (
        (event.path.length >= 2 ? nestedComponent : component) !== 'transform'
      ) {
        transformOnly = false;
      }
      if (key.startsWith('transform:')) {
        const positionKey = key === TRANSFORM_X || key === TRANSFORM_Y;
        transformPositionOnly.set(
          nodeId,
          (transformPositionOnly.get(nodeId) ?? true) && positionKey,
        );
      }
      if (key === SYS_PARENT_ID || key === SYS_INDEX) {
        parentChanges.add(nodeId);
        // Old parent: pre-batch shadow. New parent: freshly-written yNode.
        const oldParent = shadow.get(nodeId)?.parentId ?? null;
        parentsAffected.add(oldParent);
        const yNode = yNodes.get(nodeId);
        const parentId =
          (yNode?.get(SYS_PARENT_ID) as string | null | undefined) ?? null;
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
    touched.set(nodeId, prefixes);
    // If the node had no top-map classification yet, it's a pure touch.
    if (!op) nodeOps.set(nodeId, 'touched');
  }

  return {
    transformOnly: transformOnly && nodeOps.size > 0,
    nodeOps,
    touched,
    transformPositionOnly,
    parentChanges,
    reparented,
    parentsWithReorder,
    parentsAffected,
    empty: nodeOps.size === 0 && touched.size === 0,
  };
}
