import { hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import { encodeRootProtectionSeed } from './rootProtectionSeed';
import {
  inspectHydratedRootTypes,
  KNOWN_ROOTS,
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
} from '../../doc/workspaceRoots';

const MAX_RAW_WORKSPACE_UPDATE_BYTES = 8 * 1024 * 1024;
// Only the extra proof for rootless collected edits is bounded. Dense updates
// remain limited by bytes, and seed inspection limits trigger a full fallback.
const MAX_COLLECTED_ITEM_INSPECTIONS = 250_000;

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
  readonly unresolvedItems: readonly Y.Item[];
  readonly missingDeletionCoverage: boolean;
}

interface DecodedClientItems {
  readonly items: readonly Y.Item[];
  readonly monotoneEnds: boolean;
}

function decodedItemsByClient(
  structs: readonly Y.AbstractStruct[],
): ReadonlyMap<number, DecodedClientItems> {
  const byClient = new Map<number, Y.Item[]>();
  for (const struct of structs) {
    if (!(struct instanceof Y.Item)) continue;
    const items = byClient.get(struct.id.client) ?? [];
    items.push(struct);
    byClient.set(struct.id.client, items);
  }
  const indexed = new Map<number, DecodedClientItems>();
  for (const [client, items] of byClient) {
    items.sort((left, right) => left.id.clock - right.id.clock);
    indexed.set(client, { items, monotoneEnds: hasMonotoneEnds(items) });
  }
  return indexed;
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
  decodedItems: ReadonlyMap<number, DecodedClientItems>,
  id: Y.ID,
): Y.Item | null {
  const group = decodedItems.get(id.client);
  if (group) {
    const first = group.monotoneEnds
      ? firstStructEndingAfter(group.items, id.clock)
      : 0;
    // Preserve first-match semantics even for overlapping hostile client blocks.
    for (let i = first; i < group.items.length; i++) {
      const item = group.items[i]!;
      if (item.id.clock > id.clock) break;
      if (id.clock < item.id.clock + item.length) return item;
    }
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
  decodedItems: ReadonlyMap<number, DecodedClientItems>,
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

/** Sorted decoded client blocks may overlap; arbitrary bytes need not have
 * monotone ends. In that case retain the exact original prefix walk. */
function hasMonotoneEnds(structs: readonly Y.AbstractStruct[]): boolean {
  let previousEnd = -Infinity;
  for (const struct of structs) {
    const end = struct.id.clock + struct.length;
    if (end < previousEnd) return false;
    previousEnd = end;
  }
  return true;
}

function firstStructEndingAfter(
  structs: readonly Y.AbstractStruct[],
  clock: number,
): number {
  let low = 0;
  let high = structs.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const struct = structs[middle]!;
    if (struct.id.clock + struct.length <= clock) low = middle + 1;
    else high = middle;
  }
  return low;
}

function inspectDecodedUpdateRoots(
  doc: Y.Doc,
  decoded: ReturnType<typeof Y.decodeUpdate>,
): DecodedUpdateRoots {
  const decodedItems = decodedItemsByClient(decoded.structs);
  const decodedStructs = decodedStructsByClient(decoded.structs);
  const roots = new Set<string>();
  const unresolvedItems: Y.Item[] = [];
  let missingDeletionCoverage = false;
  const inspectItem = (item: Y.Item): void => {
    const rootName = rootNameOfItem(doc, decodedItems, item);
    if (rootName) roots.add(rootName);
    else unresolvedItems.push(item);
  };
  for (const { items } of decodedItems.values()) {
    for (const item of items) inspectItem(item);
  }
  decoded.ds.clients.forEach((deletions, clientId) => {
    const integrated = doc.store.clients.get(clientId) ?? [];
    const incomingItems = decodedItems.get(clientId)?.items ?? [];
    const incomingStructs = decodedStructs.get(clientId) ?? [];
    const itemsCanSeek = hasMonotoneEnds(incomingItems);
    const structsCanSeek = hasMonotoneEnds(incomingStructs);
    const inspectDeletedStructs = (
      structs: readonly (Y.Item | Y.GC)[],
      canSeek: boolean,
    ): void => {
      for (const deletion of deletions) {
        const endClock = deletion.clock + deletion.len;
        const first = canSeek
          ? firstStructEndingAfter(structs, deletion.clock)
          : 0;
        for (let index = first; index < structs.length; index += 1) {
          const struct = structs[index]!;
          if (struct.id.clock >= endClock) break;
          if (struct.id.clock + struct.length <= deletion.clock) continue;
          if (struct instanceof Y.Item) inspectItem(struct);
        }
      }
    };
    inspectDeletedStructs(integrated, true);
    inspectDeletedStructs(incomingItems, itemsCanSeek);
    // Each stream is clock-sorted. Equal clocks choose integrated first,
    // matching stable sort of [...integrated, ...incomingStructs].
    for (const deletion of deletions) {
      const endClock = deletion.clock + deletion.len;
      let coveredUntil = deletion.clock;
      let oldIndex = firstStructEndingAfter(integrated, deletion.clock);
      let newIndex = structsCanSeek
        ? firstStructEndingAfter(incomingStructs, deletion.clock)
        : 0;
      while (
        oldIndex < integrated.length ||
        newIndex < incomingStructs.length
      ) {
        const oldStruct = integrated[oldIndex];
        const newStruct = incomingStructs[newIndex];
        const takeOld =
          oldStruct && (!newStruct || oldStruct.id.clock <= newStruct.id.clock);
        const struct = takeOld ? oldStruct : newStruct!;
        if (takeOld) oldIndex += 1;
        else newIndex += 1;
        if (struct.id.clock > coveredUntil || coveredUntil >= endClock) break;
        if (struct.id.clock + struct.length <= coveredUntil) continue;
        coveredUntil = Math.max(coveredUntil, struct.id.clock + struct.length);
      }
      if (coveredUntil < endClock) missingDeletionCoverage = true;
    }
  });
  return { roots, unresolvedItems, missingDeletionCoverage };
}

/** A collected parent has no root ancestry left. Only the isolated application's
 * actual GC ranges prove those bytes inert; missing dependencies cannot. */
function hasOnlyCollectedItemRanges(
  doc: Y.Doc,
  items: readonly Y.Item[],
): boolean {
  if (doc.store.pendingStructs !== null || doc.store.pendingDs !== null)
    return false;
  let inspections = 0;
  return items.every((item) => {
    const structs = doc.store.clients.get(item.id.client) ?? [];
    const end = item.id.clock + item.length;
    let covered = item.id.clock;
    for (
      let i = firstStructEndingAfter(structs, covered);
      i < structs.length && covered < end;
      i++
    ) {
      const struct = structs[i]!;
      if (++inspections > MAX_COLLECTED_ITEM_INSPECTIONS) return false;
      if (!(struct instanceof Y.GC) || struct.id.clock > covered) return false;
      covered = struct.id.clock + struct.length;
    }
    return covered >= end;
  });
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
  let decoded: ReturnType<typeof Y.decodeUpdate>;
  try {
    decoded = Y.decodeUpdate(rawUpdate);
  } catch {
    return Object.freeze({
      ok: false,
      code: 'INVALID_WORKSPACE_UPDATE' as const,
      protectedRoots: Object.freeze([]),
    });
  }
  const clone = new Y.Doc({ gc: false });
  try {
    Y.applyUpdate(clone, encodeRootProtectionSeed(workspace.ydoc, decoded));
    let decodedRoots: DecodedUpdateRoots;
    try {
      decodedRoots = inspectDecodedUpdateRoots(clone, decoded);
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
    if (decodedRoots.missingDeletionCoverage) {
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
    if (
      decodedRoots.unresolvedItems.length > 0 &&
      !hasOnlyCollectedItemRanges(clone, decodedRoots.unresolvedItems)
    ) {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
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
