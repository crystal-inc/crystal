import * as Y from 'yjs';
import { NODES, projectParentLinksInSteps, readHierarchyParent } from '@repo/engine/scene';
import { PAGES } from './workspaceRoots';

/** Fewer removed nodes than this are removed with the update itself. */
const REMOVAL_PARTS_MIN_NODES = 64;
/** Structs a removed node stands for when sizing a removal part. */
const STRUCTS_PER_REMOVED_NODE = 16;
/** Structs decoded per struct a part applies: decoding is the cheaper half. */
const READ_STRUCTS_PER_APPLIED = 2;
/** Deleted structs examined per struct a part applies, while preparing. */
const SCAN_STRUCTS_PER_APPLIED = 4;
/** Units of work (structs examined) between suspensions of a preparation. */
const SCAN_STEP = 64;

export interface WorkspaceUpdatePart {
  /** Applies the part to the document; absent when the part only prepared. */
  readonly apply?: (origin?: unknown) => void;
  /**
   * With `apply`: about how much work applying it is, in structs and delete
   * ranges, for pacing the next part by what this one cost.
   */
  readonly size?: number;
  /**
   * On the first part of a large removal: per page, the topmost nodes it
   * removes. The parts after it remove their subtrees, children first.
   */
  readonly removedRoots?: ReadonlyMap<string, readonly string[]>;
}

export interface WorkspaceUpdateParts {
  /**
   * The next part, or `null` once the update is spent. A part applies about
   * `minStructs` structs, more only where one node's writes span further, or
   * prepares work bounded by `minStructs`. No position in the document is
   * remembered between calls, so any transaction may run between them.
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
 *
 * Structs integrate in clock order per client, so a part closes only where no
 * node it touches has writes further on: writes that visit the same nodes
 * twice in one update (all x, then all y) leave no such place before the end.
 */
export function createWorkspaceUpdateParts(
  ydoc: Y.Doc,
  update: Uint8Array,
): WorkspaceUpdateParts {
  return new UpdateParts(ydoc, Y.createUpdateReader(update));
}

/**
 * The parts of an update that carries at least `minStructs` structs or removes
 * many nodes, else `null`. Meant for a small update, whose size alone does not
 * decide: it is examined now for work bounded by `minStructs`, and an update
 * whose deletes cannot be told apart within that is parted too.
 */
export function workspaceUpdatePartsIfLarge(
  ydoc: Y.Doc,
  update: Uint8Array,
  minStructs: number,
): WorkspaceUpdateParts | null {
  const parts = new UpdateParts(ydoc, Y.createUpdateReader(update));
  while (!parts.read(minStructs)) if (parts.structCount >= minStructs) return parts;
  if (parts.structCount >= minStructs) return parts;
  return parts.removesManyNodes(minStructs * SCAN_STRUCTS_PER_APPLIED) ? parts : null;
}

type Struct = Y.Item | Y.GC | Y.Skip;
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
type Owner = string;

/** What an item is to the scene, for grouping what the update does by node. */
interface ItemRole {
  /**
   * The node whose content the item is: a node id in one page's node map, so
   * every entry the update writes under that id, and what it deletes of
   * them, is one node (a node's own entry owns itself).
   */
  readonly owner: Owner | undefined;
  readonly kind: 'page' | 'nodes' | 'node' | 'other';
}

const OTHER: ItemRole = { owner: undefined, kind: 'other' };
const PENDING = null;

/** The node `nodeId` of the node map held by the item at `nodes`. */
const nodeOwner = (nodes: Y.ID, nodeId: string): Owner =>
  `${nodes.client}:${nodes.clock}/${nodeId}`;

class UpdateParts implements WorkspaceUpdateParts {
  private readonly structs: Struct[] = [];
  private readonly roles: (ItemRole | typeof PENDING)[] = [];
  /** Per client, the indexes of its structs in this update, in clock order. */
  private readonly byClient = new Map<number, number[]>();
  /** Per client, the struct holding each first and last clock: what IDs name. */
  private readonly atClock = new Map<number, Map<number, number>>();
  private readonly deferred: number[] = [];
  private resolution: Generator<void, void, void> | null = null;
  private readonly lastIndex = new Map<Owner, number>();
  private readonly storeRoles = new Map<Y.Item, ItemRole>();
  private readonly nodeMaps: Map<unknown, string>;
  private readonly pagesRoot: Y.Map<unknown>;
  private ds: DeleteSet | null = null;
  private assignment: Generator<void, void, void> | null = null;
  private readonly dsByOwner = new Map<Owner, [number, number, number][]>();
  /** What the update deletes outside the nodes it writes into. */
  private readonly unowned: DeleteSet = Y.createDeleteSet();
  private unownedRanges = 0;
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

  /**
   * Whether what the update deletes outside its nodes removes many nodes, or
   * cannot be told within about `budget` structs examined. Read whole first.
   */
  removesManyNodes(budget: number): boolean {
    if (!this.assignDeletes(budget)) return true;
    const scan = scanRemovedNodes(
      this.ydoc,
      this.nodeMaps,
      this.unowned,
      new Map(),
      REMOVAL_PARTS_MIN_NODES,
    );
    for (let units = 0; units < budget; units += SCAN_STEP) {
      const step = scan.next();
      if (step.done) return step.value >= REMOVAL_PARTS_MIN_NODES;
    }
    return true;
  }

  next(minStructs: number): WorkspaceUpdatePart | null {
    if (!this.read(minStructs * READ_STRUCTS_PER_APPLIED)) return {};
    if (!this.assignDeletes(minStructs * SCAN_STRUCTS_PER_APPLIED)) return {};
    if (this.position < this.structs.length) return this.nextStructPart(minStructs);
    return this.nextTailPart(minStructs);
  }

  /**
   * Decode up to `max` more structs, or resolve about as many forward
   * references; `true` once the update is read whole and resolved.
   */
  read(max: number): boolean {
    if (this.resolution) {
      if (!runSteps(this.resolution, max)) return false;
      this.resolution = null;
      return true;
    }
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
    this.resolution = this.resolveDeferred();
    return this.read(max);
  }

  /**
   * Roles of structs that refer to structs read after them, in one pass: a
   * struct is resolved once what it refers to is, its dependents after it.
   */
  private *resolveDeferred(): Generator<void, void, void> {
    const waiting = new Map<number, number[]>();
    const ready: number[] = [];
    let visits = 0;
    for (const index of this.deferred) {
      if (++visits % SCAN_STEP === 0) yield;
      const dependency = this.dependencyOf(this.structs[index]!);
      if (dependency !== undefined && this.roles[dependency] === PENDING) {
        const dependents = waiting.get(dependency);
        if (dependents) dependents.push(index);
        else waiting.set(dependency, [index]);
      } else ready.push(index);
    }
    this.deferred.length = 0;
    for (let next = 0; next < ready.length; next += 1) {
      if (++visits % SCAN_STEP === 0) yield;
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
      for (const index of dependents) {
        if (++visits % SCAN_STEP === 0) yield;
        this.roles[index] = OTHER;
      }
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
    if (typeof parent === 'string')
      return parent === PAGES && struct.parentSub !== null ? { owner: undefined, kind: 'page' } : OTHER;
    if (parent instanceof Y.ID) {
      const container = this.roleOfId(parent);
      if (container === PENDING) return PENDING;
      if (struct.parentSub !== null) {
        if (container.kind === 'nodes')
          return { owner: nodeOwner(parent, struct.parentSub), kind: 'node' };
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
    // A node's entry is overwritten only under its own id: the same node.
    if (sibling.kind === 'node') return sibling;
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
    else if (this.nodeMaps.has(parent) && item.parentSub !== null)
      role = {
        owner: nodeOwner((parent as Y.AbstractType<unknown>)._item!.id, item.parentSub),
        kind: 'node',
      };
    else {
      for (let type = parent; type instanceof Y.AbstractType; ) {
        const holder = type._item;
        if (!holder) break;
        if (this.nodeMaps.has(holder.parent) && holder.parentSub !== null) {
          const nodes = holder.parent as Y.AbstractType<unknown>;
          role = { owner: nodeOwner(nodes._item!.id, holder.parentSub), kind: 'other' };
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
    if (!runSteps(this.assignment, budget)) return false;
    this.assigned = true;
    return true;
  }

  /**
   * Walks the deleted ranges by clock. Any transaction may split, merge or
   * append the document's structs while this is suspended, so a position in
   * its struct arrays is found again from the clock after every suspension.
   */
  private *deleteAssignment(): Generator<void, void, void> {
    const store = this.ydoc.store;
    const assign = (owner: Owner | undefined, client: number, clock: number, len: number) => {
      if (owner !== undefined && this.lastIndex.has(owner)) {
        let ranges = this.dsByOwner.get(owner);
        if (!ranges) {
          ranges = [];
          this.dsByOwner.set(owner, ranges);
        }
        const last = ranges[ranges.length - 1];
        if (last && last[0] === client && last[1] + last[2] === clock) last[2] += len;
        else ranges.push([client, clock, len]);
      } else {
        // Struct by struct, a deleted run is many adjacent ranges: one range.
        const ranges = this.unowned.clients.get(client);
        const last = ranges?.[ranges.length - 1];
        if (last && last.clock + last.len === clock) last.len += len;
        else {
          addRange(this.unowned, [client, clock, len]);
          this.unownedRanges += 1;
        }
      }
    };
    const meter = new Meter();
    for (const [client, ranges] of this.ds!.clients) {
      const indexes = this.byClient.get(client);
      const cursor = new StoreCursor(store, client, meter);
      for (const { clock, len } of ranges) {
        if (meter.charge(1)) {
          yield;
          cursor.invalidate();
        }
        const end = clock + len;
        let at = clock;
        while (at < Math.min(end, cursor.state())) {
          const struct = cursor.structAt(at);
          const stop = Math.min(end, cursor.state(), struct.id.clock + struct.length);
          const role = struct instanceof Y.Item ? this.storeRole(struct) : OTHER;
          assign(role.owner, client, at, stop - at);
          at = stop;
          if (meter.charge(1)) {
            yield;
            cursor.invalidate();
          }
        }
        if (indexes && at < end) {
          // This update's own structs: never changed by a transaction.
          let index = findStructPosition(this.structs, indexes, at);
          for (; index < indexes.length && at < end; index += 1) {
            if (meter.charge(1)) yield;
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
    let ranges = 0;
    for (const owner of owners)
      for (const range of this.dsByOwner.get(owner) ?? []) {
        addRange(ds, range);
        ranges += 1;
      }
    const structs = this.structs.slice(start, end);
    const ydoc = this.ydoc;
    return {
      apply: (origin) => Y.applyUpdateStructs(ydoc, structs, ds, origin),
      size: structs.length + ranges,
    };
  }

  /** What the update deletes outside its nodes, a large removal in parts. */
  private nextTailPart(minStructs: number): WorkspaceUpdatePart | null {
    if (this.tail === 'done') return null;
    if (this.tail === null) {
      if (this.unownedRanges === 0) {
        this.tail = 'done';
        return null;
      }
      // Structs may have moved a child out of a removed subtree; they are
      // all applied now, so removing children before parents is safe.
      this.tail = planRemoval(this.ydoc, this.nodeMaps, this.unowned);
    }
    if (this.tail !== 'whole') {
      const part = this.tail.next(minStructs);
      if (part) return part;
      this.tail = 'whole';
    }
    this.tail = 'done';
    const ds = this.unowned;
    const ydoc = this.ydoc;
    return {
      apply: (origin) => Y.applyUpdateStructs(ydoc, [], ds, origin),
      size: this.unownedRanges,
    };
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
type RemovalOrder = [Y.Item[], Map<string, string[]>];

interface RemovalPlan {
  /** The next removal part, or `null` once the removal is spent. */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * The node entries `ds` deletes, found and ordered over several calls, then
 * removed in parts children first. Nothing to remove in parts: an empty plan.
 * Items are kept by reference and removed by ID, which no transaction moves.
 */
function planRemoval(
  ydoc: Y.Doc,
  nodeMaps: ReadonlyMap<unknown, string>,
  ds: DeleteSet,
): RemovalPlan {
  const planning = planRemovalSteps(ydoc, nodeMaps, ds);
  let plan: RemovalOrder | null = null;
  let start = 0;
  return {
    next(minStructs) {
      if (plan === null) {
        // Prepare about as much as a part would examine.
        const budget = minStructs * SCAN_STRUCTS_PER_APPLIED;
        for (let units = 0; plan === null && units < budget; units += SCAN_STEP) {
          const progress = planning.next();
          if (!progress.done) continue;
          if (progress.value === null) return null;
          plan = progress.value;
        }
        if (plan === null) return {};
      }
      const [order, roots] = plan;
      if (start >= order.length) return null;
      const size = Math.max(1, Math.ceil(minStructs / STRUCTS_PER_REMOVED_NODE));
      const items = order.slice(start, start + size);
      const first = start === 0;
      start += size;
      const removal = Y.createDeleteSet();
      for (const item of items) addRange(removal, [item.id.client, item.id.clock, item.length]);
      return {
        apply: (origin) => Y.applyUpdateStructs(ydoc, [], removal, origin),
        size: items.length * STRUCTS_PER_REMOVED_NODE,
        ...(first ? { removedRoots: roots } : {}),
      };
    },
  };
}

/** The removal's order and roots, or `null` when too few nodes to part it. */
function* planRemovalSteps(
  ydoc: Y.Doc,
  nodeMaps: ReadonlyMap<unknown, string>,
  ds: DeleteSet,
): Generator<void, RemovalOrder | null, void> {
  const removed: RemovedNodesByPage = new Map();
  const count = yield* scanRemovedNodes(ydoc, nodeMaps, ds, removed, Infinity);
  if (count < REMOVAL_PARTS_MIN_NODES) return null;
  return yield* removalOrder(removed);
}

/**
 * Collect into `removed` the live node entries of known pages that `ds`
 * deletes, suspending every {@link SCAN_STEP} structs examined; stops at
 * `limit` nodes. Returns how many it collected. A position in the document's
 * struct arrays is found again from the clock after every suspension.
 */
function* scanRemovedNodes(
  ydoc: Y.Doc,
  nodeMaps: ReadonlyMap<unknown, string>,
  ds: DeleteSet,
  removed: RemovedNodesByPage,
  limit: number,
): Generator<void, number, void> {
  const store = ydoc.store;
  const meter = new Meter();
  let count = 0;
  for (const [client, ranges] of ds.clients) {
    const cursor = new StoreCursor(store, client, meter);
    for (const { clock, len } of ranges) {
      if (meter.charge(1)) {
        yield;
        cursor.invalidate();
      }
      const end = clock + len;
      let at = clock;
      while (at < Math.min(end, cursor.state())) {
        const struct = cursor.structAt(at);
        // Only an entry starting inside the range is one it deletes.
        const inside = struct.id.clock >= clock;
        at = struct.id.clock + struct.length;
        if (inside && collectRemovedNode(struct, nodeMaps, removed) && ++count >= limit)
          return count;
        if (meter.charge(1)) {
          yield;
          cursor.invalidate();
        }
      }
    }
  }
  return count;
}

/** Record `struct` when it is a live node entry of a known page. */
function collectRemovedNode(
  struct: Y.Item | Y.GC,
  nodeMaps: ReadonlyMap<unknown, string>,
  removed: RemovedNodesByPage,
): boolean {
  if (!(struct instanceof Y.Item) || struct.deleted || struct.parentSub === null) return false;
  const pageId = nodeMaps.get(struct.parent);
  if (pageId === undefined) return false;
  const nodes = struct.parent as Y.Map<unknown>;
  if (nodes._map.get(struct.parentSub) !== struct) return false;
  let page = removed.get(pageId);
  if (!page) {
    page = new Map();
    removed.set(pageId, page);
  }
  if (page.has(struct.parentSub)) return false;
  page.set(struct.parentSub, {
    item: struct,
    parentId: readHierarchyParent((struct.content as Y.ContentType).type as Y.Map<unknown>),
  });
  return true;
}

/** Removed items children first, and the topmost node ids on each page. */
function* removalOrder(removed: RemovedNodesByPage): Generator<void, RemovalOrder, void> {
  const order: Y.Item[] = [];
  const roots = new Map<string, string[]>();
  let visits = 0;
  for (const [pageId, nodes] of removed) {
    const parents = yield* projectParentLinksInSteps(nodes, SCAN_STEP);
    const pendingChildren = new Map<string, number>();
    const pageRoots: string[] = [];
    for (const [id, parentId] of parents) {
      if (++visits % SCAN_STEP === 0) yield;
      if (parentId === null) pageRoots.push(id);
      else pendingChildren.set(parentId, (pendingChildren.get(parentId) ?? 0) + 1);
    }
    // A parent follows its last removed child, including projected cycle cuts.
    const ready: string[] = [];
    for (const id of nodes.keys()) {
      if (++visits % SCAN_STEP === 0) yield;
      if (!pendingChildren.has(id)) ready.push(id);
    }
    for (let next = 0; next < ready.length; next += 1) {
      if (++visits % SCAN_STEP === 0) yield;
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

/** Work counted in structs examined, a suspension due every step. */
class Meter {
  private spent = 0;

  /** Count `units`; `true` when a suspension is due. */
  charge(units: number): boolean {
    this.spent += units;
    if (this.spent < SCAN_STEP) return false;
    this.spent = 0;
    return true;
  }
}

/** Run `steps` for about `units` of work; `true` once it is done. */
function runSteps(steps: Generator<void, unknown, void>, units: number): boolean {
  for (let spent = 0; spent < units; spent += SCAN_STEP) if (steps.next().done) return true;
  return false;
}

/**
 * One client's live struct array, read within one step of a suspended walk.
 * Any transaction may split, merge or append structs while the walk is
 * suspended, so nothing read is kept past {@link invalidate}, which the walk
 * calls after every suspension; positions are then found again by clock.
 */
class StoreCursor {
  private structs: (Y.Item | Y.GC)[] | null = null;
  private known = 0;
  private hint = -1;
  private readonly store: Y.Doc['store'];
  private readonly client: number;
  private readonly meter: Meter;

  constructor(store: Y.Doc['store'], client: number, meter: Meter) {
    this.store = store;
    this.client = client;
    this.meter = meter;
  }

  invalidate(): void {
    this.structs = null;
    this.hint = -1;
  }

  /** The next clock of this client the document lacks. */
  state(): number {
    return this.load().known;
  }

  /** The struct holding `clock`, which must be below {@link state}. */
  structAt(clock: number): Y.Item | Y.GC {
    const structs = this.load().structs!;
    // A sorted walk asks for the struct it found last or the one after it.
    for (let index = this.hint; index >= 0 && index <= this.hint + 1 && index < structs.length; index += 1) {
      const struct = structs[index]!;
      if (struct.id.clock <= clock && clock < struct.id.clock + struct.length) {
        this.hint = index;
        return struct;
      }
    }
    this.meter.charge(Math.ceil(Math.log2(structs.length + 1)));
    this.hint = Y.findIndexSS(structs, clock);
    return structs[this.hint]!;
  }

  private load(): this {
    if (this.structs === null) {
      this.structs = this.store.clients.get(this.client) ?? [];
      const last = this.structs[this.structs.length - 1];
      this.known = last ? last.id.clock + last.length : 0;
    }
    return this;
  }
}
