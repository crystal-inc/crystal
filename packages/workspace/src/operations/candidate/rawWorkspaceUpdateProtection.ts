import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import {
  KNOWN_ROOTS,
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
} from '../../design-document/workspaceRoots';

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

interface DecodedUpdateRoots {
  readonly roots: ReadonlySet<string>;
  readonly unresolved: boolean;
  /** An inserted item lands as sequence content directly in a root. */
  readonly rootSequence: boolean;
}

/**
 * The authority's pending structs of the clients this update writes for. Yjs
 * keeps structs that start past a gap pending and integrates them when a later
 * update fills the gap, so whether they land in a root is decided by the
 * update that fills it — judged together with them, not on its own.
 */
function pendingStructsOf(
  doc: Y.Doc,
  clients: ReadonlySet<number>,
  maxPendingBytes: number,
): readonly Y.AbstractStruct[] {
  const pending = doc.store.pendingStructs;
  if (!pending) return [];
  // Only an update from a client whose history the pending structs wait on
  // can integrate them; every other update leaves them pending, unread.
  if (![...pending.missing.keys()].some((clientId) => clients.has(clientId)))
    return [];
  if (pending.update.byteLength > maxPendingBytes)
    throw new Error('pending workspace structs exceed inspection bound');
  // Yjs keeps the pending structs as a v2-encoded update.
  return Y.decodeUpdateV2(pending.update).structs.filter((struct) =>
    clients.has(struct.id.client),
  );
}

/**
 * Both clock-sorted lists of each client as one. Nothing is dropped: where the
 * update and a pending struct cover the same clocks, Yjs integrates whichever
 * reaches further, so both are judged.
 */
function concatByClock<Entry extends { id: Y.ID }>(
  primary: ReadonlyMap<number, readonly Entry[]>,
  secondary: ReadonlyMap<number, readonly Entry[]>,
): ReadonlyMap<number, readonly Entry[]> {
  if (secondary.size === 0) return primary;
  const merged = new Map<number, readonly Entry[]>(primary);
  secondary.forEach((entries, clientId) => {
    merged.set(
      clientId,
      [...(primary.get(clientId) ?? []), ...entries].sort(
        (left, right) => left.id.clock - right.id.clock,
      ),
    );
  });
  return merged;
}

/**
 * The lookup `itemAtId` binary-searches must stay disjoint: the update's items,
 * plus the pending items that cover clocks the update does not.
 */
function disjointLookup(
  primary: ReadonlyMap<number, readonly Y.Item[]>,
  secondary: ReadonlyMap<number, readonly Y.Item[]>,
): ReadonlyMap<number, readonly Y.Item[]> {
  if (secondary.size === 0) return primary;
  const merged = new Map<number, readonly Y.Item[]>(primary);
  secondary.forEach((entries, clientId) => {
    const own = primary.get(clientId) ?? [];
    const covered = mergedClockIntervals(own);
    const outside = entries.filter((entry) => {
      const start = entry.id.clock;
      const end = structEnd(entry);
      return !covered.some(([from, to]) => start < to && end > from);
    });
    merged.set(
      clientId,
      [...own, ...outside].sort(
        (left, right) => left.id.clock - right.id.clock,
      ),
    );
  });
  return merged;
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

/**
 * Whether an inserted item becomes sequence content of a root, decided the way
 * Yjs integrates it: an item without parent info takes its left neighbour's
 * parent and key, else its right neighbour's. A root holds only keyed (map)
 * content, so sequence content there is an incompatible root.
 */
function insertsRootSequence(
  doc: Y.Doc,
  decodedItems: ReadonlyMap<number, readonly Y.Item[]>,
  item: Y.Item,
  visited: Set<Y.Item> = new Set(),
): boolean {
  if (visited.has(item)) return false;
  visited.add(item);
  if (typeof item.parent === 'string') return item.parentSub === null;
  if (item.parent instanceof Y.AbstractType)
    return item.parent._item === null && item.parentSub === null;
  if (item.parent instanceof Y.ID) return false;
  const left = item.origin ? itemAtId(doc, decodedItems, item.origin) : null;
  const neighbor =
    left ??
    (item.rightOrigin ? itemAtId(doc, decodedItems, item.rightOrigin) : null);
  return neighbor
    ? insertsRootSequence(doc, decodedItems, neighbor, visited)
    : false;
}

function inspectDecodedUpdateRoots(
  doc: Y.Doc,
  rawUpdate: Uint8Array,
  maxInspections: number,
  maxPendingBytes: number,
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
  let rootSequence = false;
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
  // Root placement is judged for every struct Yjs would integrate once this
  // update applies: a client's structs integrate contiguously from the clock
  // the document already holds, and anything past a gap waits as pending. An
  // update that fills a gap integrates the authority's pending structs behind
  // it, so those are judged with it — otherwise content refused here could
  // enter by arriving first, past a gap, and being integrated by a later
  // update that is judged on its own.
  const pending = pendingStructsOf(
    doc,
    new Set(decodedStructs.keys()),
    maxPendingBytes,
  );
  const pendingItems = decodedItemsByClient(pending);
  const pendingCount = [...pendingItems.values()].reduce(
    (count, items) => count + items.length,
    0,
  );
  if (itemCount + pendingCount > maxInspections)
    throw new Error('raw workspace update exceeds inspection bound');
  const integrating = concatByClock(
    decodedStructs,
    decodedStructsByClient(pending),
  );
  const resolvableItems = disjointLookup(decodedItems, pendingItems);
  integrating.forEach((structs, clientId) => {
    let next = Y.getState(doc.store, clientId);
    for (const struct of structs) {
      // A merged update marks history it does not carry with a Skip; it
      // covers nothing, so what follows it still starts past a gap.
      if (struct instanceof Y.Skip) continue;
      if (struct.id.clock > next) break;
      next = Math.max(next, structEnd(struct));
      if (
        !rootSequence &&
        struct instanceof Y.Item &&
        insertsRootSequence(doc, resolvableItems, struct)
      )
        rootSequence = true;
    }
  });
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
    // its whole range. A document's store holds each client's structs
    // contiguously from clock 0, so it is one interval up to its state; only
    // the update's own structs need merging, keeping this the update's cost.
    const stored = Y.getState(doc.store, clientId);
    const covered = mergedClockIntervals(
      stored > 0 ? [{ id: Y.createID(clientId, 0), length: stored }] : [],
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
  return Object.freeze({ roots, unresolved, rootSequence });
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
 * Pure pre-persistence guard for raw browser updates, run before op-log
 * append/publication. It reads the authoritative document in place and never
 * changes it: every struct and deletion the update carries is resolved to the
 * root it lands in, through the update itself or the authority's store. Its
 * cost is the update's, not the document's — copying the document to apply the
 * update to a probe made validating a 38-byte edit of a 90 MB file take seconds.
 */
export function inspectRawWorkspaceUpdateProtection(
  workspace: WorkspaceDoc,
  rawUpdate: Uint8Array,
  maxUpdateBytes = MAX_RAW_WORKSPACE_UPDATE_BYTES,
): RawWorkspaceUpdateProtectionResultV1 {
  return inspectUpdateAgainstAuthority(
    workspace.ydoc,
    rawUpdate,
    maxUpdateBytes,
  );
}

/**
 * The same verdict against any authority's Y.Doc — for a complete snapshot
 * that is an empty one, so the snapshot is judged exactly like the update that
 * would create it, without building the document it describes.
 */
export function inspectUpdateAgainstAuthority(
  authority: Y.Doc,
  rawUpdate: Uint8Array,
  maxUpdateBytes: number,
): RawWorkspaceUpdateProtectionResultV1 {
  const refuse = (
    code: Exclude<RawWorkspaceUpdateProtectionResultV1, { ok: true }>['code'],
    protectedRoots: readonly string[] = [],
  ): RawWorkspaceUpdateProtectionResultV1 =>
    Object.freeze({
      ok: false as const,
      code,
      protectedRoots: Object.freeze([...protectedRoots]),
    });
  if (
    !(rawUpdate instanceof Uint8Array) ||
    rawUpdate.byteLength === 0 ||
    !Number.isSafeInteger(maxUpdateBytes) ||
    maxUpdateBytes <= 0 ||
    rawUpdate.byteLength > maxUpdateBytes
  ) {
    return refuse('INVALID_WORKSPACE_UPDATE');
  }
  let decodedRoots: DecodedUpdateRoots;
  try {
    decodedRoots = inspectDecodedUpdateRoots(
      authority,
      rawUpdate,
      maxStructInspections(maxUpdateBytes),
      maxUpdateBytes,
    );
  } catch {
    return refuse('INVALID_WORKSPACE_UPDATE');
  }
  const protectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter((rootName) =>
    decodedRoots.roots.has(rootName),
  );
  if (protectedRoots.length > 0)
    return refuse('PROTECTED_ROOT_MUTATION', protectedRoots);
  if ([...decodedRoots.roots].some((rootName) => !KNOWN_ROOTS.has(rootName)))
    return refuse('UNKNOWN_WORKSPACE_ROOT');
  // Every struct and deletion must resolve against the update or the store;
  // anything else depends on state the authority does not have.
  if (decodedRoots.unresolved) return refuse('INVALID_WORKSPACE_UPDATE');
  if (decodedRoots.rootSequence) return refuse('INCOMPATIBLE_WORKSPACE_ROOT');
  return Object.freeze({ ok: true as const });
}
