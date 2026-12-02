import * as Y from 'yjs';
import { NODES, projectParentLinks, readHierarchyParent } from '@repo/engine/scene';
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
   * `minStructs` structs (or reads that many while preparing a removal). It
   * can end before a new node or between contiguous edits to distinct nodes.
   */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * A V1 update of a workspace document read in parts that apply in order to the
 * same state the whole update gives, so a large remote write can be integrated
 * over several tasks. Boundaries belong to pages already in `ydoc`. A large
 * delete-only tail removes children before their parents and then applies its
 * original delete set. A mixed tail applies its structs and deletes together.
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
  const isBoundary = (struct: Y.Item | Y.GC, previous: Y.Item | Y.GC): boolean => {
    if (!(struct instanceof Y.Item)) return false;
    const parent = struct.parent;
    if (
      struct.parentSub !== null &&
      parent instanceof Y.ID &&
      nodeMapIds.has(`${parent.client}:${parent.clock}`)
    )
      return true;

    if (!(previous instanceof Y.Item)) return false;
    const node = existingNodeOwner(ydoc.store, nodeMaps, struct);
    if (!node) return false;
    const previousNode = existingNodeOwner(ydoc.store, nodeMaps, previous);
    return previousNode !== undefined && previousNode !== node;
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
      // The first V1 field counts struct blocks. Tail structs may move a child
      // out of a subtree, so only a delete-only tail can remove parents early.
      if (part[0] !== 0) return { update: part };
      last = part;
      removal = planRemoval(ydoc, nodeMaps, Y.decodeUpdate(part).ds);
      return this.next(minStructs);
    },
  };
}

/** Resolve a wire item to the existing node that owns its type or field. */
function existingNodeOwner(
  store: Y.Doc['store'],
  nodeMaps: ReadonlyMap<unknown, string>,
  struct: Y.Item,
): Y.Item | undefined {
  const parent = struct.parent;
  const reference =
    parent instanceof Y.ID ? parent : (struct.origin ?? struct.rightOrigin);
  if (!reference || reference.clock >= Y.getState(store, reference.client)) return;
  const item = Y.getItem(store, reference);
  if (!(item instanceof Y.Item)) return;
  let type = item.parent;
  if (parent instanceof Y.ID) {
    if (!(item.content instanceof Y.ContentType)) return;
    type = item.content.type;
  }
  while (type instanceof Y.AbstractType) {
    const owner = type._item;
    if (!owner) return;
    if (nodeMaps.has(owner.parent)) return owner;
    type = owner.parent;
  }
  return undefined;
}

/** Whether the update carries enough changes to warrant applying it in parts. */
export function workspaceUpdateNeedsSlicing(
  ydoc: Y.Doc,
  update: Uint8Array,
  minStructs: number,
): boolean {
  const { structs, ds } = Y.decodeUpdate(update);
  if (structs.length >= minStructs) return true;
  const scan = scanRemovedNodes(
    ydoc,
    pageNodeMaps(ydoc),
    ds,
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
  readonly item: Y.Item;
  readonly parentId: unknown;
}

type RemovedNodesByPage = Map<string, Map<string, RemovedNode>>;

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
  const removed: RemovedNodesByPage = new Map();
  const scan = scanRemovedNodes(ydoc, nodeMaps, ds, removed, Infinity);
  let order: Y.Item[] | null = null;
  let roots: Map<string, string[]> | null = null;
  let start = 0;
  return {
    next(minStructs) {
      if (order === null) {
        // Read about as many structs as a part would apply.
        for (let read = 0; read < minStructs; read += SCAN_STEP) {
          const progress = scan.next();
          if (progress.done) {
            if (progress.value < REMOVAL_PARTS_MIN_NODES) return null;
            [order, roots] = removalOrder(removed);
            break;
          }
        }
        if (order === null) return { update: null };
      }
      if (start >= order.length) return null;
      const size = Math.max(1, Math.ceil(minStructs / STRUCTS_PER_REMOVED_NODE));
      const items = order.slice(start, start + size);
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
  removed: RemovedNodesByPage,
  limit: number,
): Generator<void, number, void> {
  let read = 0;
  let count = 0;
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
        let page = removed.get(pageId);
        if (!page) {
          page = new Map();
          removed.set(pageId, page);
        }
        if (page.has(struct.parentSub)) continue;
        page.set(struct.parentSub, {
          item: struct,
          parentId: readHierarchyParent(node),
        });
        if (++count >= limit) return count;
      }
    }
  }
  return count;
}

/** Removed items children first, and the topmost node ids on each page. */
function removalOrder(
  removed: RemovedNodesByPage,
): [Y.Item[], Map<string, string[]>] {
  const order: Y.Item[] = [];
  const roots = new Map<string, string[]>();
  for (const [pageId, nodes] of removed) {
    const parents = projectParentLinks(nodes);
    const pendingChildren = new Map<string, number>();
    const pageRoots: string[] = [];
    for (const [id, parentId] of parents) {
      if (parentId === null) pageRoots.push(id);
      else pendingChildren.set(parentId, (pendingChildren.get(parentId) ?? 0) + 1);
    }
    // A parent follows its last removed child, including projected cycle cuts.
    const ready = [...nodes.keys()].filter((id) => !pendingChildren.has(id));
    for (let next = 0; next < ready.length; next += 1) {
      const id = ready[next]!;
      order.push(nodes.get(id)!.item);
      const parentId = parents.get(id);
      if (parentId == null) continue;
      const remaining = pendingChildren.get(parentId)! - 1;
      if (remaining === 0) ready.push(parentId);
      else pendingChildren.set(parentId, remaining);
    }
    roots.set(pageId, pageRoots);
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
