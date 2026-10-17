import { hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import {
  inspectHydratedRootTypes,
  KNOWN_ROOTS,
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
} from '../../doc/workspaceRoots';

const MAX_RAW_WORKSPACE_UPDATE_BYTES = 8 * 1024 * 1024;
/** Struct inspections admitted per default byte budget; scales with the budget. */
const RAW_WORKSPACE_STRUCT_INSPECTIONS_PER_DEFAULT_BUDGET = 250_000;

/**
 * Inspection work is bounded in proportion to the bytes the caller admits. A
 * fixed count would refuse a legitimate seed that fits its byte budget — an
 * imported design is many small structs — while the per-byte rate keeps a
 * hostile update's work as bounded as before.
 */
function maxStructInspections(maxUpdateBytes: number): number {
  return Math.ceil(
    (RAW_WORKSPACE_STRUCT_INSPECTIONS_PER_DEFAULT_BUDGET * maxUpdateBytes) /
      MAX_RAW_WORKSPACE_UPDATE_BYTES,
  );
}

/** Index of the first entry of a clock-sorted, disjoint list ending after `clock`. */
function firstEndingAfter<Entry>(
  entries: readonly Entry[],
  clock: number,
  endOf: (entry: Entry) => number,
): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (endOf(entries[middle]!) <= clock) low = middle + 1;
    else high = middle;
  }
  return low;
}

const structEnd = (struct: { id: Y.ID; length: number }) =>
  struct.id.clock + struct.length;

/** Disjoint, clock-sorted intervals covered by either struct list of one client. */
function mergedClockIntervals(
  ...lists: readonly (readonly { id: Y.ID; length: number }[] | undefined)[]
): readonly (readonly [start: number, end: number])[] {
  const intervals = lists
    .flatMap((list) => list ?? [])
    .map(
      (struct) => [struct.id.clock, struct.id.clock + struct.length] as const,
    )
    .sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

export type RawWorkspaceUpdateProtectionResultV1 =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      code:
        | 'PROTECTED_ROOT_MUTATION'
        | 'UNKNOWN_WORKSPACE_ROOT'
        | 'INCOMPATIBLE_WORKSPACE_ROOT'
        | 'INVALID_WORKSPACE_UPDATE';
      protectedRoots: readonly string[];
    }>;

function rootNameOfType(type: Y.AbstractType<unknown>): string | null {
  let current: Y.AbstractType<unknown> = type;
  const visited = new Set<Y.AbstractType<unknown>>();
  while (!visited.has(current)) {
    visited.add(current);
    const item = current._item;
    if (!item) {
      try {
        return Y.findRootTypeKey(current);
      } catch {
        return null;
      }
    }
    if (typeof item.parent === 'string') return item.parent;
    if (item.parent instanceof Y.AbstractType) {
      current = item.parent as Y.AbstractType<unknown>;
      continue;
    }
    return null;
  }
  return null;
}

function protectedRootHash(doc: Y.Doc, rootName: string): string {
  const root = doc.getMap<unknown>(rootName);
  return hashCanonicalJsonValue({
    rootName,
    value: root.toJSON(),
  });
}

interface DecodedUpdateRoots {
  readonly roots: ReadonlySet<string>;
  readonly unresolved: boolean;
}

function decodedItemsByClient(
  structs: readonly Y.AbstractStruct[],
): ReadonlyMap<number, readonly Y.Item[]> {
  const byClient = new Map<number, Y.Item[]>();
  for (const struct of structs) {
    if (!(struct instanceof Y.Item)) continue;
    const items = byClient.get(struct.id.client) ?? [];
    items.push(struct);
    byClient.set(struct.id.client, items);
  }
  for (const items of byClient.values()) {
    items.sort((left, right) => left.id.clock - right.id.clock);
  }
  return byClient;
}

function decodedStructsByClient(
  structs: readonly Y.AbstractStruct[],
): ReadonlyMap<number, readonly Y.AbstractStruct[]> {
  const byClient = new Map<number, Y.AbstractStruct[]>();
  for (const struct of structs) {
    const entries = byClient.get(struct.id.client) ?? [];
    entries.push(struct);
    byClient.set(struct.id.client, entries);
  }
  for (const entries of byClient.values()) {
    entries.sort((left, right) => left.id.clock - right.id.clock);
  }
  return byClient;
}

function itemAtId(
  doc: Y.Doc,
  decodedItems: ReadonlyMap<number, readonly Y.Item[]>,
  id: Y.ID,
): Y.Item | null {
  const decoded = decodedItems.get(id.client);
  if (decoded) {
    const item = decoded[firstEndingAfter(decoded, id.clock, structEnd)];
    if (item && item.id.clock <= id.clock) return item;
  }
  const integrated = doc.store.clients.get(id.client);
  if (!integrated || integrated.length === 0) return null;
  const last = integrated[integrated.length - 1];
  if (!last) return null;
  if (id.clock < 0 || id.clock >= last.id.clock + last.length) return null;
  const struct = integrated[Y.findIndexSS(integrated, id.clock)];
  return struct instanceof Y.Item ? struct : null;
}

function rootNameOfItem(
  doc: Y.Doc,
  decodedItems: ReadonlyMap<number, readonly Y.Item[]>,
  item: Y.Item,
  visited: Set<Y.Item> = new Set(),
): string | null {
  if (visited.has(item)) return null;
  visited.add(item);
  if (typeof item.parent === 'string') return item.parent;
  if (item.parent instanceof Y.AbstractType) {
    return rootNameOfType(item.parent);
  }
  if (item.parent instanceof Y.ID) {
    const parent = itemAtId(doc, decodedItems, item.parent);
    return parent ? rootNameOfItem(doc, decodedItems, parent, visited) : null;
  }
  for (const neighborId of [item.origin, item.rightOrigin]) {
    if (!neighborId) continue;
    const neighbor = itemAtId(doc, decodedItems, neighborId);
    if (!neighbor) continue;
    const rootName = rootNameOfItem(doc, decodedItems, neighbor, visited);
    if (rootName) return rootName;
  }
  return null;
}

function inspectDecodedUpdateRoots(
  doc: Y.Doc,
  rawUpdate: Uint8Array,
  maxInspections: number,
): DecodedUpdateRoots {
  const decoded = Y.decodeUpdate(rawUpdate);
  const decodedItems = decodedItemsByClient(decoded.structs);
  const itemCount = [...decodedItems.values()].reduce(
    (count, items) => count + items.length,
    0,
  );
  if (itemCount > maxInspections)
    throw new Error('raw workspace update exceeds inspection bound');
  const decodedStructs = decodedStructsByClient(decoded.structs);
  const roots = new Set<string>();
  let unresolved = false;
  let inspections = 0;
  const inspectItem = (item: Y.Item): void => {
    inspections += 1;
    if (inspections > maxInspections) {
      throw new Error('raw workspace update exceeds inspection bound');
    }
    const rootName = rootNameOfItem(doc, decodedItems, item);
    if (rootName) roots.add(rootName);
    else unresolved = true;
  };
  for (const items of decodedItems.values()) {
    for (const item of items) inspectItem(item);
  }
  decoded.ds.clients.forEach((deletions, clientId) => {
    const inspectDeletedStructs = (
      structs: readonly (Y.Item | Y.GC)[] | undefined,
    ): void => {
      if (!structs || structs.length === 0) return;
      for (const deletion of deletions) {
        const endClock = deletion.clock + deletion.len;
        for (
          let index = firstEndingAfter(structs, deletion.clock, structEnd);
          index < structs.length;
          index += 1
        ) {
          const struct = structs[index]!;
          if (struct.id.clock >= endClock) break;
          if (struct instanceof Y.Item) inspectItem(struct);
        }
      }
    };
    inspectDeletedStructs(doc.store.clients.get(clientId));
    inspectDeletedStructs(decodedItems.get(clientId));
    // A deletion is resolved when the structs either side already holds cover
    // its whole range; merged intervals answer that with one lookup each.
    const covered = mergedClockIntervals(
      doc.store.clients.get(clientId),
      decodedStructs.get(clientId),
    );
    for (const deletion of deletions) {
      const endClock = deletion.clock + deletion.len;
      const interval =
        covered[
          firstEndingAfter(covered, deletion.clock, (interval) => interval[1])
        ];
      if (!interval || interval[0] > deletion.clock || interval[1] < endClock)
        unresolved = true;
    }
  });
  return Object.freeze({ roots, unresolved });
}

/**
 * The same guard for a transaction this document just committed itself. Its
 * changed parent types already name every root it wrote or deleted in, so no
 * clone is needed: re-applying a local update to a copy of the document is
 * O(document) per edit and decides nothing the transaction does not say.
 * Bytes whose origin is not this document's own transaction — anything
 * received or restored — still go through
 * {@link inspectRawWorkspaceUpdateProtection}.
 */
export function inspectLocalWorkspaceTransaction(
  transaction: Y.Transaction,
): RawWorkspaceUpdateProtectionResultV1 {
  const roots = new Set<string>();
  for (const type of transaction.changedParentTypes.keys()) {
    const rootName = rootNameOfType(type as Y.AbstractType<unknown>);
    if (rootName === null)
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    roots.add(rootName);
  }
  const protectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter((rootName) =>
    roots.has(rootName),
  );
  if (protectedRoots.length > 0)
    return Object.freeze({
      ok: false,
      code: 'PROTECTED_ROOT_MUTATION' as const,
      protectedRoots: Object.freeze([...protectedRoots]),
    });
  if ([...roots].some((rootName) => !KNOWN_ROOTS.has(rootName)))
    return Object.freeze({
      ok: false,
      code: 'UNKNOWN_WORKSPACE_ROOT' as const,
      protectedRoots: Object.freeze([]),
    });
  return Object.freeze({ ok: true as const });
}

/**
 * Pure pre-persistence guard for raw browser updates. The bytes are applied
 * only to an isolated clone and never reach the authoritative WorkspaceDoc.
 * The server document runtime must call this before op-log append/publication.
 */
export function inspectRawWorkspaceUpdateProtection(
  workspace: WorkspaceDoc,
  rawUpdate: Uint8Array,
  maxUpdateBytes = MAX_RAW_WORKSPACE_UPDATE_BYTES,
): RawWorkspaceUpdateProtectionResultV1 {
  if (
    !(rawUpdate instanceof Uint8Array) ||
    rawUpdate.byteLength === 0 ||
    !Number.isSafeInteger(maxUpdateBytes) ||
    maxUpdateBytes <= 0 ||
    rawUpdate.byteLength > maxUpdateBytes
  ) {
    return Object.freeze({
      ok: false,
      code: 'INVALID_WORKSPACE_UPDATE',
      protectedRoots: Object.freeze([]),
    });
  }
  const clone = new Y.Doc({ gc: false });
  try {
    Y.applyUpdate(clone, Y.encodeStateAsUpdate(workspace.ydoc));
    let decodedRoots: DecodedUpdateRoots;
    try {
      decodedRoots = inspectDecodedUpdateRoots(
        clone,
        rawUpdate,
        maxStructInspections(maxUpdateBytes),
      );
    } catch {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    const structurallyProtectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter(
      (rootName) => decodedRoots.roots.has(rootName),
    );
    if (structurallyProtectedRoots.length > 0) {
      return Object.freeze({
        ok: false,
        code: 'PROTECTED_ROOT_MUTATION' as const,
        protectedRoots: Object.freeze([...structurallyProtectedRoots]),
      });
    }
    if (
      [...decodedRoots.roots].some((rootName) => !KNOWN_ROOTS.has(rootName))
    ) {
      return Object.freeze({
        ok: false,
        code: 'UNKNOWN_WORKSPACE_ROOT' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    if (decodedRoots.unresolved) {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    const before = new Map(
      SERVER_WRITE_ONLY_WORKSPACE_ROOTS.map((rootName) => [
        rootName,
        protectedRootHash(clone, rootName),
      ]),
    );
    const changedRoots = new Set<string>();
    const afterTransaction = (transaction: Y.Transaction) => {
      for (const type of transaction.changedParentTypes.keys()) {
        const rootName = rootNameOfType(type as Y.AbstractType<unknown>);
        if (rootName) changedRoots.add(rootName);
      }
    };
    clone.on('afterTransaction', afterTransaction);
    try {
      Y.applyUpdate(clone, rawUpdate, 'raw-browser-update-probe');
    } catch {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    } finally {
      clone.off('afterTransaction', afterTransaction);
    }
    try {
      inspectHydratedRootTypes(clone);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      return Object.freeze({
        ok: false,
        code: message.includes('unknown root')
          ? ('UNKNOWN_WORKSPACE_ROOT' as const)
          : ('INCOMPATIBLE_WORKSPACE_ROOT' as const),
        protectedRoots: Object.freeze([]),
      });
    }
    const protectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter(
      (rootName) =>
        changedRoots.has(rootName) ||
        before.get(rootName) !== protectedRootHash(clone, rootName),
    );
    if (protectedRoots.length > 0) {
      return Object.freeze({
        ok: false,
        code: 'PROTECTED_ROOT_MUTATION' as const,
        protectedRoots: Object.freeze([...protectedRoots]),
      });
    }
    return Object.freeze({ ok: true as const });
  } finally {
    clone.destroy();
  }
}
