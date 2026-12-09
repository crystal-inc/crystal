/**
 * Keyed-row write helpers — the write side of the "keyed internal rows, public
 * ordered array" storage used by `layoutGrids`, `exportSettings`, and
 * `componentPropertyDefs`. Each public array entry is stored as an independently
 * mergeable top-level Y.Map key (`<prefix><id>`) plus an order key
 * (`<orderPrefix><id>`), so peers adding / editing distinct ids concurrently
 * preserve both changes. The matching READ side lives in `shadow.ts`
 * (`readKeyedRows` / `readComponentPropertyDefs`).
 */

import * as Y from 'yjs';
import type { ComponentPropertyDefsComponent } from '../nodes/types';
import {
  COMPONENT_PROPERTY_DEF_ORDER_PREFIX,
  COMPONENT_PROPERTY_DEF_PREFIX,
  COMPONENT_PROPERTY_DEFS_PRESENT,
  componentPropertyDefKey,
} from './keys';
import { deepClone } from '../utils/clone';

interface StoredKeyedRow<T> {
  item: T;
  order: number;
}

function keyedRowsForWrite<T extends object>(
  yNode: Y.Map<unknown>,
  prefix: string,
  orderPrefix: string,
): Array<{ id: string; item: T; order: number }> {
  const byId = new Map<string, { id: string; item: T; order: number }>();
  for (const [field, value] of yNode) {
    if (!field.startsWith(prefix)) continue;
    const id = decodeURIComponent(field.slice(prefix.length));
    const rec = value as StoredKeyedRow<T> | undefined;
    if (rec) byId.set(id, { id, item: rec.item, order: rec.order });
  }
  for (const [field, value] of yNode) {
    if (!field.startsWith(orderPrefix) || typeof value !== 'number') continue;
    const id = decodeURIComponent(field.slice(orderPrefix.length));
    const entry = byId.get(id);
    if (entry) entry.order = value;
  }
  return [...byId.values()].sort(
    (a, b) => a.order - b.order || a.id.localeCompare(b.id),
  );
}

/**
 * A fresh row id needs to be unique among concurrent authors, so that two
 * peers adding the same row content at once keep both rows after the merge.
 * It is minted from a random 32-bit value — not from the store's client id,
 * because row identity must not depend on the CRDT backend — and keeps the
 * `new:<uint32>:<hash>` shape ids minted from the client id already have.
 */
function randomUint32(): number {
  const crypto = (
    globalThis as {
      crypto?: { getRandomValues?: (array: Uint32Array) => Uint32Array };
    }
  ).crypto;
  if (crypto?.getRandomValues)
    return crypto.getRandomValues(new Uint32Array(1))[0]!;
  return Math.floor(Math.random() * 0x100000000);
}

function stableRowHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** Initial detached-shell writer: no reads from the unattached Y.Map. */
export function writeInitialKeyedRows<T extends object>(
  yNode: Y.Map<unknown>,
  presenceKey: string,
  prefix: string,
  items: readonly T[],
): void {
  yNode.set(presenceKey, true);
  const occurrences = new Map<string, number>();
  items.forEach((item, order) => {
    const hash = stableRowHash(item);
    const occurrence = occurrences.get(hash) ?? 0;
    occurrences.set(hash, occurrence + 1);
    const id = `initial:${hash}:${occurrence}`;
    yNode.set(`${prefix}${encodeURIComponent(id)}`, {
      item: deepClone(item),
      order,
    } satisfies StoredKeyedRow<T>);
  });
}

/** Diff a public array onto independently mergeable stable row ids. */
export function writeKeyedRows<T extends object>(
  yNode: Y.Map<unknown>,
  presenceKey: string,
  prefix: string,
  orderPrefix: string,
  desired: readonly T[],
): void {
  const current = keyedRowsForWrite<T>(yNode, prefix, orderPrefix);
  const unused = new Set(current.map((entry) => entry.id));
  const assigned: Array<{ id: string; item: T; order: number; previous?: T }> =
    [];

  // Preserve identity for unchanged rows even when an earlier row was removed.
  for (const item of desired) {
    const exact = current.find(
      (entry) =>
        unused.has(entry.id) &&
        JSON.stringify(entry.item) === JSON.stringify(item),
    );
    if (!exact) {
      assigned.push({ id: '', item, order: assigned.length });
      continue;
    }
    unused.delete(exact.id);
    assigned.push({
      id: exact.id,
      item,
      order: exact.order,
      previous: exact.item,
    });
  }
  // Remaining same-position rows are edits, not delete+add.
  assigned.forEach((entry, index) => {
    if (entry.id) return;
    const positional = current[index];
    if (positional && unused.has(positional.id)) {
      unused.delete(positional.id);
      entry.id = positional.id;
      entry.order = positional.order;
      entry.previous = positional.item;
      return;
    }
    const base = `new:${randomUint32()}:${stableRowHash(entry.item)}`;
    let id = base;
    let suffix = 1;
    while (
      current.some((candidate) => candidate.id === id) ||
      assigned.some((candidate) => candidate !== entry && candidate.id === id)
    ) {
      id = `${base}:${suffix++}`;
    }
    entry.id = id;
    entry.order = index;
  });

  for (const id of unused) {
    yNode.delete(`${prefix}${encodeURIComponent(id)}`);
    yNode.delete(`${orderPrefix}${encodeURIComponent(id)}`);
  }
  for (const entry of assigned) {
    if (
      entry.previous &&
      JSON.stringify(entry.previous) === JSON.stringify(entry.item)
    )
      continue;
    yNode.set(`${prefix}${encodeURIComponent(entry.id)}`, {
      item: deepClone(entry.item),
      order: entry.order,
    } satisfies StoredKeyedRow<T>);
  }
  const currentSurvivors = current
    .filter((entry) => !unused.has(entry.id))
    .map((entry) => entry.id);
  const desiredIds = assigned.map((entry) => entry.id);
  const orderChanged =
    JSON.stringify(currentSurvivors) !== JSON.stringify(desiredIds);
  if (orderChanged) {
    desiredIds.forEach((id, order) =>
      yNode.set(`${orderPrefix}${encodeURIComponent(id)}`, order),
    );
  }
  yNode.set(presenceKey, true);
}

export function deletePrefixed(yNode: Y.Map<unknown>, prefix: string): void {
  for (const key of [...yNode.keys()])
    if (key.startsWith(prefix)) yNode.delete(key);
}

interface StoredComponentPropertyDef {
  definition: ComponentPropertyDefsComponent['definitions'][number];
  order: number;
}

/**
 * Each definition is one independently mergeable top-level Y.Map entry, so
 * peers adding or editing distinct ids concurrently preserve both changes.
 * The value is a JSON record because edits to one definition are an intentional
 * per-definition LWW unit; ordering metadata has a stable-id tie-break.
 */
export function writeComponentPropertyDefs(
  yNode: Y.Map<unknown>,
  c: Partial<ComponentPropertyDefsComponent>,
): void {
  if (!c.definitions) return;
  const current = componentPropertyDefsForWrite(yNode);
  const desiredIds = new Set(c.definitions.map((def) => def.id));
  for (const id of current.keys()) {
    if (desiredIds.has(id)) continue;
    yNode.delete(componentPropertyDefKey(id));
    yNode.delete(
      `${COMPONENT_PROPERTY_DEF_ORDER_PREFIX}${encodeURIComponent(id)}`,
    );
  }
  c.definitions.forEach((definition, order) => {
    const next: StoredComponentPropertyDef = {
      definition: deepClone(definition),
      order,
    };
    const key = componentPropertyDefKey(definition.id);
    const visible = current.get(definition.id);
    const stored = yNode.get(key);
    if (
      !visible ||
      JSON.stringify(visible.definition) !== JSON.stringify(definition)
    ) {
      if (JSON.stringify(stored) !== JSON.stringify(next)) yNode.set(key, next);
    }
    if (visible?.order !== order) {
      yNode.set(
        `${COMPONENT_PROPERTY_DEF_ORDER_PREFIX}${encodeURIComponent(definition.id)}`,
        order,
      );
    }
  });
  yNode.set(COMPONENT_PROPERTY_DEFS_PRESENT, true);
}

function componentPropertyDefsForWrite(
  yNode: Y.Map<unknown>,
): Map<string, StoredComponentPropertyDef> {
  const out = new Map<string, StoredComponentPropertyDef>();
  for (const [field, value] of yNode) {
    if (!field.startsWith(COMPONENT_PROPERTY_DEF_PREFIX)) continue;
    const id = decodeURIComponent(
      field.slice(COMPONENT_PROPERTY_DEF_PREFIX.length),
    );
    const rec = value as StoredComponentPropertyDef | undefined;
    if (rec) out.set(id, { definition: rec.definition, order: rec.order });
  }
  for (const [field, value] of yNode) {
    if (
      !field.startsWith(COMPONENT_PROPERTY_DEF_ORDER_PREFIX) ||
      typeof value !== 'number'
    )
      continue;
    const id = decodeURIComponent(
      field.slice(COMPONENT_PROPERTY_DEF_ORDER_PREFIX.length),
    );
    const entry = out.get(id);
    if (entry) entry.order = value;
  }
  return out;
}
