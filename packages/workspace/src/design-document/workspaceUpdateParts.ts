import * as Y from 'yjs';
import { NODES, projectParentLinks, readHierarchyParent } from '@repo/engine/scene';
import { PAGES } from './workspaceRoots';

/** Fewer removed nodes than this are removed with the update itself. */
const REMOVAL_PARTS_MIN_NODES = 64;
/** Structs a removed node stands for when sizing a removal part. */
const STRUCTS_PER_REMOVED_NODE = 16;
/** Structs decoded per struct a part applies: decoding is the cheaper half. */
const READ_STRUCTS_PER_APPLIED = 2;
/** Deleted structs examined per struct a part applies, while preparing. */
const SCAN_STRUCTS_PER_APPLIED = 4;

export interface WorkspaceUpdatePart {
  /** Applies the part to the document; absent when the part only prepared. */
  readonly apply?: (origin?: unknown) => void;
  /**
   * On the first part of a large removal: per page, the topmost nodes it
   * removes. The parts after it remove their subtrees, children first.
   */
  readonly removedRoots?: ReadonlyMap<string, readonly string[]>;
}

export interface WorkspaceUpdateParts {
  /**
   * The next part, or `null` once the update is spent. A part applies at
   * least `minStructs` structs, or prepares about as much work.
   */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * A V1 update of a workspace document read in parts that apply in order to the
 * same state the whole update gives, so a large remote write can be integrated
 * over several tasks.
 *
 * Every part is a coherent state for each scene node: everything the update
 * writes into or deletes from a node — its fields, collection rows and text
 * body — lands in one part, so between parts a node shows either what it was
 * or what the update makes it, never a mix. The update is decoded once, over
 * the first parts, and its structs are integrated as decoded. What the update
 * deletes outside any node it writes into is deleted last; a large removal of
 * nodes then goes children first.
 */
export function createWorkspaceUpdateParts(
  ydoc: Y.Doc,
  update: Uint8Array,
): WorkspaceUpdateParts {
  return new UpdateParts(ydoc, Y.createUpdateReader(update));
}

/**
 * The parts of an update that carries at least `minStructs` structs or removes
 * many nodes, else `null`. Decodes the update now: meant for a small update,
 * whose size alone does not decide.
 */
export function workspaceUpdatePartsIfLarge(
  ydoc: Y.Doc,
  update: Uint8Array,
  minStructs: number,
): WorkspaceUpdateParts | null {
  const parts = new UpdateParts(ydoc, Y.createUpdateReader(update));
  parts.readAll();
  return parts.structCount >= minStructs || parts.removesManyNodes() ? parts : null;
}

type Struct = Y.Item | Y.GC | Y.Skip;
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
type Owner = string;

/** What an item is to the scene, for grouping what the update does by node. */
interface ItemRole {
  /** The node whose content the item is (a node's own entry owns itself). */
  readonly owner: Owner | undefined;
  readonly kind: 'page' | 'nodes' | 'node' | 'other';
}

const OTHER: ItemRole = { owner: undefined, kind: 'other' };
const PENDING = null;

const idKey = (client: number, clock: number): string => `${client}:${clock}`;

class UpdateParts implements WorkspaceUpdateParts {
  private readonly structs: Struct[] = [];
  private readonly roles: (ItemRole | typeof PENDING)[] = [];
  /** Per client, the indexes of its structs in this update, in clock order. */
  private readonly byClient = new Map<number, number[]>();
  /** Per client, the struct holding each first and last clock: what IDs name. */
  private readonly atClock = new Map<number, Map<number, number>>();
  private readonly deferred: number[] = [];
  private readonly lastIndex = new Map<Owner, number>();
  private readonly storeRoles = new Map<Y.Item, ItemRole>();
  private readonly nodeMaps: Map<unknown, string>;
  private readonly pagesRoot: Y.Map<unknown>;
  private ds: DeleteSet | null = null;
  private assignment: Generator<void, void, void> | null = null;
  private readonly dsByOwner = new Map<Owner, [number, number, number][]>();
  private readonly unowned: [number, number, number][] = [];
  private assigned = false;
  private position = 0;
  private tail: RemovalPlan | 'whole' | 'done' | null = null;

  private readonly ydoc: Y.Doc;
  private readonly reader: ReturnType<typeof Y.createUpdateReader>;

  constructor(ydoc: Y.Doc, reader: ReturnType<typeof Y.createUpdateReader>) {
    this.ydoc = ydoc;
    this.reader = reader;
    this.nodeMaps = pageNodeMaps(ydoc);
    this.pagesRoot = ydoc.getMap(PAGES);
  }

  get structCount(): number {
    return this.structs.length;
  }

  readAll(): void {
    while (!this.read(Infinity));
  }

  /** Whether what the update deletes outside its nodes removes many nodes. */
  removesManyNodes(): boolean {
    this.readAll();
    while (!this.assignDeletes(Infinity));
    const scan = scanRemovedNodes(
      this.ydoc,
      this.nodeMaps,
      this.unownedDeleteSet(),
      new Map(),
      REMOVAL_PARTS_MIN_NODES,
    );
    let step = scan.next();
    while (!step.done) step = scan.next();
    return step.value >= REMOVAL_PARTS_MIN_NODES;
  }

  next(minStructs: number): WorkspaceUpdatePart | null {
    if (!this.read(minStructs * READ_STRUCTS_PER_APPLIED)) return {};
    if (!this.assignDeletes(minStructs * SCAN_STRUCTS_PER_APPLIED)) return {};
    if (this.position < this.structs.length) return this.nextStructPart(minStructs);
    return this.nextTailPart(minStructs);
  }

  /** Decode up to `max` more structs; `true` once the update is read whole. */
  private read(max: number): boolean {
    if (this.ds) return true;
    for (const struct of this.reader.read(max)) {
      const index = this.structs.length;
      this.structs.push(struct);
      let indexes = this.byClient.get(struct.id.client);
      if (!indexes) {
        indexes = [];
        this.byClient.set(struct.id.client, indexes);
      }
      indexes.push(index);
      let clocks = this.atClock.get(struct.id.client);
      if (!clocks) {
        clocks = new Map();
        this.atClock.set(struct.id.client, clocks);
      }
      if (!(struct instanceof Y.Skip)) {
        clocks.set(struct.id.clock, index);
        clocks.set(struct.id.clock + struct.length - 1, index);
      }
      const role = this.roleOf(struct);
      this.roles.push(role);
      if (role === PENDING) this.deferred.push(index);
      else if (role.owner !== undefined) this.lastIndex.set(role.owner, index);
    }
    const ds = this.reader.deleteSet();
    if (!ds) return false;
    this.ds = ds;
    this.resolveDeferred();
    return true;
  }

  /**
   * Roles of structs that refer to structs read after them, in one pass: a
   * struct is resolved once what it refers to is, its dependents after it.
   */
  private resolveDeferred(): void {
    const waiting = new Map<number, number[]>();
    const ready: number[] = [];
    for (const index of this.deferred) {
      const dependency = this.dependencyOf(this.structs[index]!);
      if (dependency !== undefined && this.roles[dependency] === PENDING) {
        const dependents = waiting.get(dependency);
        if (dependents) dependents.push(index);
        else waiting.set(dependency, [index]);
      } else ready.push(index);
    }
    this.deferred.length = 0;
    for (let next = 0; next < ready.length; next += 1) {
      const index = ready[next]!;
      const role = this.roleOf(this.structs[index]!) ?? OTHER;
      this.roles[index] = role;
      if (role.owner !== undefined)
        this.lastIndex.set(role.owner, Math.max(this.lastIndex.get(role.owner) ?? -1, index));
      const dependents = waiting.get(index);
      if (dependents) {
        waiting.delete(index);
        for (const dependent of dependents) ready.push(dependent);
      }
    }
    // Whatever still refers to nothing this update or the document holds.
    for (const dependents of waiting.values())
      for (const index of dependents) this.roles[index] = OTHER;
  }

  /** Index of the struct in this update that `struct`'s role is read from. */
  private dependencyOf(struct: Struct): number | undefined {
    if (!(struct instanceof Y.Item) || typeof struct.parent === 'string') return undefined;
    const id =
      struct.parent instanceof Y.ID ? struct.parent : (struct.origin ?? struct.rightOrigin);
    if (!id || id.clock < Y.getState(this.ydoc.store, id.client)) return undefined;
    const indexes = this.byClient.get(id.client);
    if (!indexes) return undefined;
    return (
      this.atClock.get(id.client)!.get(id.clock) ??
      findStructIndex(this.structs, indexes, id.clock)
    );
  }

  private roleOf(struct: Struct): ItemRole | typeof PENDING {
    if (!(struct instanceof Y.Item)) return OTHER;
    const parent = struct.parent as unknown;
    const key = idKey(struct.id.client, struct.id.clock);
    if (typeof parent === 'string')
      return parent === PAGES && struct.parentSub !== null ? { owner: undefined, kind: 'page' } : OTHER;
    if (parent instanceof Y.ID) {
      const container = this.roleOfId(parent);
      if (container === PENDING) return PENDING;
      if (struct.parentSub !== null) {
        if (container.kind === 'nodes') return { owner: key, kind: 'node' };
        if (container.kind === 'page' && struct.parentSub === NODES)
          return { owner: undefined, kind: 'nodes' };
      }
      return container.kind === 'node' || container.owner !== undefined
        ? { owner: container.owner, kind: 'other' }
        : OTHER;
    }
    // Parent and key are copied from a neighbour: an overwritten entry is the
    // same kind of entry as the one it overwrites.
    const reference = struct.origin ?? struct.rightOrigin;
    if (!reference) return OTHER;
    const sibling = this.roleOfId(reference);
    if (sibling === PENDING) return PENDING;
    if (sibling.kind === 'node') return { owner: key, kind: 'node' };
    if (sibling.kind === 'other') return sibling.owner !== undefined ? sibling : OTHER;
    return { owner: undefined, kind: sibling.kind };
  }

  /** The role of the item at `id`, in the document or earlier in this update. */
  private roleOfId(id: Y.ID): ItemRole | typeof PENDING {
    const store = this.ydoc.store;
    if (id.clock < Y.getState(store, id.client)) {
      const item = Y.getItem(store, id);
      return item instanceof Y.Item ? this.storeRole(item) : OTHER;
    }
    const indexes = this.byClient.get(id.client);
    if (!indexes) return this.ds ? OTHER : PENDING;
    const index =
      this.atClock.get(id.client)!.get(id.clock) ??
      findStructIndex(this.structs, indexes, id.clock);
    if (index === undefined) return this.ds ? OTHER : PENDING;
    return this.roles[index] ?? PENDING;
  }

  private storeRole(item: Y.Item): ItemRole {
    const known = this.storeRoles.get(item);
    if (known) return known;
    let role: ItemRole = OTHER;
    const parent = item.parent;
    if (parent === this.pagesRoot && item.parentSub !== null) role = { owner: undefined, kind: 'page' };
    else if (item.content instanceof Y.ContentType && this.nodeMaps.has(item.content.type))
      role = { owner: undefined, kind: 'nodes' };
    else if (this.nodeMaps.has(parent)) role = { owner: idKey(item.id.client, item.id.clock), kind: 'node' };
    else {
      for (let type = parent; type instanceof Y.AbstractType; ) {
        const holder = type._item;
        if (!holder) break;
        if (this.nodeMaps.has(holder.parent)) {
          role = { owner: idKey(holder.id.client, holder.id.clock), kind: 'other' };
          break;
        }
        type = holder.parent;
      }
    }
    this.storeRoles.set(item, role);
    return role;
  }

  /**
   * Sort what the update deletes by the node it belongs to, examining about
   * `budget` structs; `true` once done.
   */
  private assignDeletes(budget: number): boolean {
    if (this.assigned) return true;
    this.assignment ??= this.deleteAssignment();
    for (let step = 0; step < budget; step += SCAN_STEP) {
      if (this.assignment.next().done) {
        this.assigned = true;
        return true;
      }
    }
    return false;
  }

  private *deleteAssignment(): Generator<void, void, void> {
    const store = this.ydoc.store;
    const assign = (owner: Owner | undefined, client: number, clock: number, len: number) => {
      if (owner !== undefined && this.lastIndex.has(owner)) {
        let ranges = this.dsByOwner.get(owner);
        if (!ranges) {
          ranges = [];
          this.dsByOwner.set(owner, ranges);
        }
        ranges.push([client, clock, len]);
      } else this.unowned.push([client, clock, len]);
    };
    let read = 0;
    for (const [client, ranges] of this.ds!.clients) {
      const known = Y.getState(store, client);
      const structs = store.clients.get(client);
      const indexes = this.byClient.get(client);
      for (const { clock, len } of ranges) {
        const end = clock + len;
        let at = clock;
        if (structs && at < known) {
          for (
            let index = Y.findIndexSS(structs, at);
            index < structs.length && at < Math.min(end, known);
            index += 1
          ) {
            if (++read % SCAN_STEP === 0) yield;
            const struct = structs[index]!;
            const stop = Math.min(end, known, struct.id.clock + struct.length);
            const role = struct instanceof Y.Item ? this.storeRole(struct) : OTHER;
            assign(role.owner, client, at, stop - at);
            at = stop;
          }
        }
        if (indexes && at < end) {
          let index = findStructPosition(this.structs, indexes, at);
          for (; index < indexes.length && at < end; index += 1) {
            if (++read % SCAN_STEP === 0) yield;
            const struct = this.structs[indexes[index]!]!;
            if (struct.id.clock > at) break;
            const stop = Math.min(end, struct.id.clock + struct.length);
            assign(this.roles[indexes[index]!]?.owner, client, at, stop - at);
            at = stop;
          }
        }
        if (at < end) assign(undefined, client, at, end - at);
      }
    }
  }

  /** The next run of structs that leaves no node half written. */
  private nextStructPart(minStructs: number): WorkspaceUpdatePart {
    const start = this.position;
    let end = start;
    let closes = start;
    const owners = new Set<Owner>();
    while (end < this.structs.length) {
      if (end - start >= minStructs && closes <= end) break;
      const owner = this.roles[end]?.owner;
      if (owner !== undefined) {
        owners.add(owner);
        closes = Math.max(closes, this.lastIndex.get(owner)! + 1);
      }
      end += 1;
    }
    this.position = end;
    const ds = Y.createDeleteSet();
    for (const owner of owners)
      for (const range of this.dsByOwner.get(owner) ?? []) addRange(ds, range);
    const structs = this.structs.slice(start, end);
    const ydoc = this.ydoc;
    return { apply: (origin) => Y.applyUpdateStructs(ydoc, structs, ds, origin) };
  }

  private unownedDeleteSet(): DeleteSet {
    const ds = Y.createDeleteSet();
    for (const range of this.unowned) addRange(ds, range);
    return ds;
  }

  /** What the update deletes outside its nodes, a large removal in parts. */
  private nextTailPart(minStructs: number): WorkspaceUpdatePart | null {
    if (this.tail === 'done') return null;
    if (this.tail === null) {
      if (this.unowned.length === 0) {
        this.tail = 'done';
        return null;
      }
      // Structs may have moved a child out of a removed subtree; they are
      // all applied now, so removing children before parents is safe.
      this.tail = planRemoval(this.ydoc, this.nodeMaps, this.unownedDeleteSet());
    }
    if (this.tail !== 'whole') {
      const part = this.tail.next(minStructs);
      if (part) return part;
      this.tail = 'whole';
    }
    this.tail = 'done';
    const ds = this.unownedDeleteSet();
    const ydoc = this.ydoc;
    return { apply: (origin) => Y.applyUpdateStructs(ydoc, [], ds, origin) };
  }
}

function addRange(ds: DeleteSet, [client, clock, len]: [number, number, number]): void {
  let items = ds.clients.get(client);
  if (!items) {
    items = [];
    ds.clients.set(client, items);
  }
  items.push({ clock, len });
}

/** Position in `indexes` of the first struct ending after `clock`. */
function findStructPosition(structs: readonly Struct[], indexes: readonly number[], clock: number): number {
  let low = 0;
  let high = indexes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const struct = structs[indexes[middle]!]!;
    if (struct.id.clock + struct.length <= clock) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Index in `structs` of the struct holding `clock`, if this update has it. */
function findStructIndex(
  structs: readonly Struct[],
  indexes: readonly number[],
  clock: number,
): number | undefined {
  const position = findStructPosition(structs, indexes, clock);
  if (position >= indexes.length) return undefined;
  const index = indexes[position]!;
  const struct = structs[index]!;
  return struct.id.clock <= clock && !(struct instanceof Y.Skip) ? index : undefined;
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
        if (order === null) return {};
      }
      if (start >= order.length) return null;
      const size = Math.max(1, Math.ceil(minStructs / STRUCTS_PER_REMOVED_NODE));
      const items = order.slice(start, start + size);
      const first = start === 0;
      start += size;
      const removal = Y.createDeleteSet();
      for (const item of items) addRange(removal, [item.id.client, item.id.clock, item.length]);
      return {
        apply: (origin) => Y.applyUpdateStructs(ydoc, [], removal, origin),
        ...(first ? { removedRoots: roots! } : {}),
      };
    },
  };
}

/** Structs read between suspensions of the delete scans. */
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
