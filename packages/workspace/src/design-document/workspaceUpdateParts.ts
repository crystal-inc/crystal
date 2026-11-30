import * as Y from 'yjs';
import { NODES, readHierarchyParent } from '@repo/engine/scene';
import { PAGES } from './workspaceRoots';

/** Fewer removed nodes than this are removed with the update itself. */
const REMOVAL_PARTS_MIN_NODES = 64;
/** Structs a removed node stands for when sizing a removal part. */
const STRUCTS_PER_REMOVED_NODE = 16;

export interface WorkspaceUpdatePart {
  /** `null` when the part only prepared what follows: nothing to apply. */
  readonly update: Uint8Array | null;
  /**
   * On the first part of a large removal: per page, the topmost nodes it
   * removes. The parts after it remove their subtrees, children first.
   */
  readonly removedRoots?: ReadonlyMap<string, readonly string[]>;
}

export interface WorkspaceUpdateParts {
  /**
   * The next part, or `null` once the update is spent. A part holds at least
   * `minStructs` structs (or reads that many while preparing a removal) and
   * never splits a scene node from its own fields: it ends just before a node
   * entry in a page's node map.
   */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * A V1 update of a workspace document read in parts that apply in order to the
 * same state the whole update gives, so a large remote write can be integrated
 * over several tasks. Node entries of pages already in `ydoc` are the boundaries;
 * a page that arrives with the update is not split. A large removal is applied
 * node by node before the last part, every child before its parent, so no part
 * leaves a node without its parent; the last part repeats it in full.
 */
export function createWorkspaceUpdateParts(
  ydoc: Y.Doc,
  update: Uint8Array,
): WorkspaceUpdateParts {
  const nodeMaps = pageNodeMaps(ydoc);
  const nodeMapIds = new Set<string>();
  for (const nodes of nodeMaps.keys()) {
    const { id } = (nodes as Y.Map<unknown>)._item!;
    nodeMapIds.add(`${id.client}:${id.clock}`);
  }
  const splitter = Y.createUpdateSplitter(update);
  const isBoundary = (struct: Y.Item | Y.GC): boolean => {
    if (!(struct instanceof Y.Item) || struct.parentSub === null) return false;
    const parent = struct.parent as unknown;
    return (
      parent instanceof Y.ID && nodeMapIds.has(`${parent.client}:${parent.clock}`)
    );
  };
  // One part read ahead: the last one carries the delete set.
  let ahead: Uint8Array | null | undefined;
  let last: Uint8Array | null = null;
  let removal: RemovalPlan | null = null;
  return {
    next(minStructs) {
      if (removal) {
        const part = removal.next(minStructs);
        if (part) return part;
        removal = null;
        const update = last!;
        last = null;
        return { update };
      }
      if (last) return null;
      const part = ahead === undefined ? splitter.next(minStructs, isBoundary) : ahead;
      if (part === null) return null;
      ahead = splitter.next(minStructs, isBoundary);
      if (ahead !== null) return { update: part };
      last = part;
      removal = planRemoval(ydoc, nodeMaps, Y.decodeUpdate(part).ds);
      return this.next(minStructs);
    },
  };
}

/** Whether applying `update` removes enough nodes to be removed in parts. */
export function removesManyNodes(ydoc: Y.Doc, update: Uint8Array): boolean {
  const scan = scanRemovedNodes(
    ydoc,
    pageNodeMaps(ydoc),
    Y.decodeUpdate(update).ds,
    new Map(),
    REMOVAL_PARTS_MIN_NODES,
  );
  let step = scan.next();
  while (!step.done) step = scan.next();
  return step.value >= REMOVAL_PARTS_MIN_NODES;
}

function pageNodeMaps(ydoc: Y.Doc): Map<unknown, string> {
  const nodeMaps = new Map<unknown, string>();
  for (const [pageId, page] of ydoc.getMap<Y.Map<unknown>>(PAGES).entries()) {
    const nodes = page.get(NODES) as Y.Map<unknown> | undefined;
    if (nodes?._item) nodeMaps.set(nodes, pageId);
  }
  return nodeMaps;
}

interface RemovedNode {
  readonly pageId: string;
  readonly item: Y.Item;
  readonly parentId: unknown;
}

interface RemovalPlan {
  /** The next removal part, or `null` once the removal is spent. */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * The node entries `ds` deletes, read over several calls, then removed in
 * parts children first. Nothing to remove in parts: an empty plan.
 */
function planRemoval(
  ydoc: Y.Doc,
  nodeMaps: ReadonlyMap<unknown, string>,
  ds: DeleteSet,
): RemovalPlan {
  const removed = new Map<string, RemovedNode>();
  const scan = scanRemovedNodes(ydoc, nodeMaps, ds, removed, Infinity);
  let order: string[] | null = null;
  let roots: Map<string, string[]> | null = null;
  let start = 0;
  return {
    next(minStructs) {
      if (order === null) {
        // Read about as many structs as a part would apply.
        for (let read = 0; read < minStructs; read += SCAN_STEP) {
          if (scan.next().done) {
            [order, roots] = removalOrder(removed);
            if (order.length < REMOVAL_PARTS_MIN_NODES) order = [];
            break;
          }
        }
        if (order === null) return { update: null };
      }
      if (start >= order.length) return null;
      const size = Math.max(1, Math.ceil(minStructs / STRUCTS_PER_REMOVED_NODE));
      const items = order
        .slice(start, start + size)
        .map((id) => removed.get(id)!.item);
      const first = start === 0;
      start += size;
      return {
        update: deleteOnlyUpdate(items),
        ...(first ? { removedRoots: roots! } : {}),
      };
    },
  };
}

type DeleteSet = ReturnType<typeof Y.decodeUpdate>['ds'];

/** Structs read between suspensions of {@link scanRemovedNodes}. */
const SCAN_STEP = 64;

/**
 * Collect into `removed` the live node entries of known pages that `ds`
 * deletes, suspending every {@link SCAN_STEP} structs; stops at `limit` nodes.
 * Returns how many it collected.
 */
function* scanRemovedNodes(
  ydoc: Y.Doc,
  nodeMaps: ReadonlyMap<unknown, string>,
  ds: DeleteSet,
  removed: Map<string, RemovedNode>,
  limit: number,
): Generator<void, number, void> {
  let read = 0;
  for (const [client, ranges] of ds.clients) {
    const structs = ydoc.store.clients.get(client);
    if (!structs) continue;
    const state = Y.getState(ydoc.store, client);
    for (const { clock, len } of ranges) {
      if (clock >= state) continue;
      const end = Math.min(clock + len, state);
      for (
        let index = Y.findIndexSS(structs, clock);
        index < structs.length && structs[index]!.id.clock < end;
        index += 1
      ) {
        if (++read % SCAN_STEP === 0) yield;
        const struct = structs[index]!;
        if (!(struct instanceof Y.Item) || struct.deleted) continue;
        if (struct.parentSub === null || struct.id.clock < clock) continue;
        const pageId = nodeMaps.get(struct.parent);
        if (pageId === undefined) continue;
        const nodes = struct.parent as Y.Map<unknown>;
        if (nodes._map.get(struct.parentSub) !== struct) continue;
        const node = (struct.content as Y.ContentType).type as Y.Map<unknown>;
        removed.set(struct.parentSub, {
          pageId,
          item: struct,
          parentId: readHierarchyParent(node),
        });
        if (removed.size >= limit) return removed.size;
      }
    }
  }
  return removed.size;
}

/** Removed ids children first, and per page the topmost of them. */
function removalOrder(
  removed: ReadonlyMap<string, RemovedNode>,
): [string[], Map<string, string[]>] {
  const depths = new Map<string, number>();
  const depthOf = (id: string): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    depths.set(id, 0); // a cycle ends here
    const parentId = removed.get(id)!.parentId;
    const depth =
      typeof parentId === 'string' && removed.has(parentId)
        ? depthOf(parentId) + 1
        : 0;
    depths.set(id, depth);
    return depth;
  };
  const order = [...removed.keys()].sort((a, b) => depthOf(b) - depthOf(a));
  const roots = new Map<string, string[]>();
  for (const id of order) {
    if (depthOf(id) !== 0) continue;
    const pageId = removed.get(id)!.pageId;
    const list = roots.get(pageId) ?? [];
    list.push(id);
    roots.set(pageId, list);
  }
  return [order, roots];
}

/** A V1 update that deletes exactly these items: no structs, one delete set. */
function deleteOnlyUpdate(items: readonly Y.Item[]): Uint8Array {
  const byClient = new Map<number, number[]>();
  for (const item of items) {
    const clocks = byClient.get(item.id.client) ?? [];
    for (let offset = 0; offset < item.length; offset += 1)
      clocks.push(item.id.clock + offset);
    byClient.set(item.id.client, clocks);
  }
  const bytes: number[] = [];
  const varUint = (value: number) => {
    let rest = value;
    while (rest > 0x7f) {
      bytes.push((rest & 0x7f) | 0x80);
      rest = Math.floor(rest / 128);
    }
    bytes.push(rest);
  };
  varUint(0); // no structs
  varUint(byClient.size);
  for (const [client, clocks] of byClient) {
    clocks.sort((a, b) => a - b);
    const ranges: [number, number][] = [];
    for (const clock of clocks) {
      const last = ranges[ranges.length - 1];
      if (last && last[0] + last[1] === clock) last[1] += 1;
      else ranges.push([clock, 1]);
    }
    varUint(client);
    varUint(ranges.length);
    for (const [clock, len] of ranges) {
      varUint(clock);
      varUint(len);
    }
  }
  return Uint8Array.from(bytes);
}
