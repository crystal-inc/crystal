/**
 * Low-level primitives for variable binding metadata. Mutate the
 * `variableBindings` component on a node — nothing else. NO resolve, NO
 * write to the bound property. Used by the higher-level `apply.ts` which
 * orchestrates bind + write + composite fanout.
 *
 * Public consumers should NOT import these directly — use the unified
 * `applyVariable` / `removeVariable` / `clearBindingAt` from `./apply`
 * instead.
 */

import type { SceneGraphLike } from '@repo/engine/scene';
import type { BindingTarget } from '@repo/engine/variables';
import {
  bindingTargetKey,
  expectedTypeForTarget,
  parseBindingTargetKey,
  readCollection,
  targetCollectionLocator,
} from '@repo/engine/variables';
import { hasComponent } from '@repo/engine/nodes';
import type { VariableBinding } from '@repo/engine/nodes';

/**
 * Add (or overwrite) a binding entry on the node. Stamps a `referenceId`
 * onto the matching collection item (fill/stroke/effect) when needed so
 * the item and the binding key share identity.
 *
 * Single-entry convenience wrapper around `writeBindingEntries`.
 */
export function writeBindingEntry(
  graph: SceneGraphLike,
  nodeId: string,
  target: BindingTarget,
  variablePath: string,
  subField?: string,
): void {
  writeBindingEntries(graph, nodeId, [{ target, variablePath, subField }]);
}

export interface BindingEntryWrite {
  target: BindingTarget;
  variablePath: string;
  subField?: string;
}

/**
 * Batched version. **Required** for fanouts (composite binding) — writing
 * N entries via N sequential `writeBindingEntry` calls inside a single
 * transaction would have each call read the same stale `existing` snapshot
 * (the shadow doesn't rebuild until the transaction commits) and the last
 * write would clobber every prior one. One merged write avoids the trap.
 */
export function writeBindingEntries(
  graph: SceneGraphLike,
  nodeId: string,
  entries: readonly BindingEntryWrite[],
): void {
  if (entries.length === 0) return;
  const node = graph.getNode(nodeId);
  if (!node) return;

  for (const { target } of entries) {
    ensureReferenceId(graph, nodeId, target);
  }

  const existing = hasComponent(node, 'variableBindings')
    ? node.components.variableBindings.bindings
    : {};
  const next: Record<string, VariableBinding> = { ...existing };

  for (const { target, variablePath, subField } of entries) {
    next[bindingTargetKey(target)] = {
      variablePath,
      expectedType: expectedTypeForTarget(target),
      ...(subField !== undefined && { subField }),
    };
  }

  graph.updateComponent(nodeId, 'variableBindings', { bindings: next });
}

/**
 * Remove a binding entry by its key. Drops the `variableBindings` component
 * entirely when no bindings remain, and clears the matching collection
 * item's `referenceId` when no other binding still references it.
 *
 * Single-entry convenience wrapper around `clearBindingEntries`.
 */
export function clearBindingEntry(
  graph: SceneGraphLike,
  nodeId: string,
  bindingKey: string,
): void {
  clearBindingEntries(graph, nodeId, [bindingKey]);
}

/**
 * Batched version. Same shadow-staleness reason as `writeBindingEntries`:
 * sequential single-key clears inside one transaction would each read the
 * same stale `existing` and the last clear would clobber the rest. One
 * merged write computes `rest` once across all removed keys.
 */
export function clearBindingEntries(
  graph: SceneGraphLike,
  nodeId: string,
  bindingKeys: readonly string[],
): void {
  if (bindingKeys.length === 0) return;
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  const remove = new Set(bindingKeys);
  const rest: Record<string, VariableBinding> = {};
  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    if (!remove.has(key)) rest[key] = binding;
  }

  if (Object.keys(rest).length === 0) {
    graph.removeComponent(nodeId, 'variableBindings');
  } else {
    graph.updateComponent(nodeId, 'variableBindings', { bindings: rest });
  }

  for (const key of bindingKeys) {
    clearOrphanReferenceId(graph, nodeId, key, rest);
  }
}

// --- internals ---

/**
 * Stamp `target.itemKey` onto the matching collection item's `referenceId`
 * so the item and its binding key share identity. No-op if the binding
 * addresses a non-collection target, the node has no items in that
 * collection, or some item already carries the requested id.
 *
 * Strategy when no item carries the id yet: pick the first item that has
 * no `referenceId` and stamp it. Handles "user bound a variable to fill[0]
 * for the first time" — caller supplied a fresh id via `target.fillKey`,
 * we propagate it onto the item.
 */
function ensureReferenceId(
  graph: SceneGraphLike,
  nodeId: string,
  target: BindingTarget,
): void {
  const loc = targetCollectionLocator(target);
  if (!loc) return;

  const node = graph.getNode(nodeId);
  if (!node) return;

  const items = readCollection(node, loc.collection);
  if (!items || items.length === 0) return;
  if (items.some((item) => item.referenceId === loc.itemKey)) return;

  const idx = items.findIndex((item) => !item.referenceId);
  if (idx < 0) return;

  graph.updateCollectionItem(nodeId, loc.collection, idx, {
    referenceId: loc.itemKey,
  });
}

/**
 * When the removed binding pointed at a collection item, strip the item's
 * `referenceId` unless another binding still references the same id.
 */
function clearOrphanReferenceId(
  graph: SceneGraphLike,
  nodeId: string,
  removedKey: string,
  remaining: Record<string, unknown>,
): void {
  const target = safeParse(removedKey);
  const loc = target ? targetCollectionLocator(target) : null;
  if (!target || !loc) return;

  // Another binding on the same item keeps the referenceId alive.
  const prefix = `${target.kind}:${loc.itemKey}:`;
  if (Object.keys(remaining).some((k) => k.startsWith(prefix))) return;

  const idx = graph.findCollectionItemIndex(nodeId, loc.collection, loc.itemKey);
  if (idx < 0) return;

  graph.clearCollectionItemField(nodeId, loc.collection, idx, 'referenceId');
}

function safeParse(key: string): ReturnType<typeof parseBindingTargetKey> | null {
  try { return parseBindingTargetKey(key); } catch { return null; }
}
