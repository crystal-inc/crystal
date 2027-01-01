import * as Y from 'yjs';
import { devTrace } from '@repo/shared';
import {
  NODES,
  projectParentLinksInSteps,
  readHierarchyParent,
  transactPartOfWrite,
} from '@repo/engine/scene';
import { PAGES } from './workspaceRoots';

/** A part this many times what it was asked for defeats the pacing; reported. */
const OVERSIZED_PART_FACTOR = 8;

/** A removal of this many nodes names its topmost nodes, for a departure. */
const REMOVAL_ROOTS_MIN_NODES = 64;
/** Structs decoded per struct a part applies: decoding is the cheaper half. */
const READ_STRUCTS_PER_APPLIED = 2;
/** Deleted structs examined per struct a part applies, while preparing. */
const SCAN_STRUCTS_PER_APPLIED = 4;
/** Units of work (structs examined) between suspensions of a preparation. */
const SCAN_STEP = 64;
/** How much cheaper walking deletes the document already holds is charged. */
const HELD_SCAN_DISCOUNT = 16;

export interface WorkspaceUpdatePart {
  /** Applies the part to the document; absent when the part only prepared. */
  readonly apply?: (origin?: unknown) => void;
  /**
   * With `apply`: about how much work applying it is, in structs plus deleted
   * clocks, for pacing the next part by what this one cost.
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
   * `minStructs` structs or deleted clocks, more only where one node's
   * changes span further, or prepares work bounded by `minStructs`. No
   * position in the document is remembered between calls, so any transaction
   * may run between them.
   */
  next(minStructs: number): WorkspaceUpdatePart | null;
}

/**
 * A V1 update of a workspace document read in parts that apply in order to the
 * same state the whole update gives, so a large remote write can be integrated
 * over several tasks.
 *
 * Every part is a coherent state for each scene node, for each page record it
 * writes, and for each record outside the scene (a top-level entry of any other
 * root): everything the update
 * writes into or deletes from a node id (its entries on any page, fields,
 * collection rows and text body) lands in one part, so between parts a node
 * shows either what it was or what the update makes it, never a mix, and a
 * node moved to another page is on exactly one of them. A part also carries
 * what its structs refer to, so nothing waits in the document as pending.
 * The update is decoded once, over the first parts, and its structs are
 * integrated as decoded. Deletes in nodes the update writes nothing into
 * follow, node by node; removed nodes go children first; deletes outside any
 * node go last.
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
 * The parts of an update that carries at least `minStructs` structs or deletes
 * as much from nodes, else `null`. Meant for a small update, whose size alone
 * does not decide: it is examined now for work bounded by `minStructs`, and an
 * update whose deletes cannot be told apart within that is parted too.
 */
export function workspaceUpdatePartsIfLarge(
  ydoc: Y.Doc,
  update: Uint8Array,
  minStructs: number,
): WorkspaceUpdateParts | null {
  const parts = new UpdateParts(ydoc, Y.createUpdateReader(update));
  while (!parts.read(minStructs))
    if (parts.structCount >= minStructs) return parts;
  if (parts.structCount >= minStructs) return parts;
  return parts.deletesMuch(minStructs) ? parts : null;
}

type Struct = Y.Item | Y.GC | Y.Skip;
type DeleteSet = ReturnType<typeof Y.createDeleteSet>;
type Owner = string;
type Range = [client: number, clock: number, len: number];

/** What an item is to the scene, for grouping what the update does by node. */
interface ItemRole {
  /**
   * The node whose content the item is: a node id, on whichever page, so
   * every entry the update writes or deletes under that id, and everything in
   * them, is one node (a node's own entry owns itself).
   */
  readonly owner: Owner | undefined;
  readonly kind: 'page' | 'nodes' | 'node' | 'other';
}

const OTHER: ItemRole = { owner: undefined, kind: 'other' };
const PENDING = null;

const nodeOwner = (nodeId: string): Owner => nodeId;
/** A record outside the scene (a Token, a Set, a Theme…): kept whole like a node. */
const entryOwner = (root: string, key: string): Owner =>
  `\u0001${root}\u0001${key}`;

/** What the update deletes of one owner, or outside every owner. */
interface Deletes {
  readonly ranges: Range[];
  clocks: number;
}

interface RemovedNode {
  readonly owner: Owner;
  /** Read from the entry when the order is built, not when it was found. */
  readonly parentId: unknown;
}

/** Per page, the live node entries the update deletes, by node id. */
type RemovedNodesByPage = Map<string, Map<string, RemovedNode>>;

class UpdateParts implements WorkspaceUpdateParts {
  private readonly structs: Struct[] = [];
  private readonly roles: (ItemRole | typeof PENDING)[] = [];
  /** Per client, the indexes of its structs in this update, in clock order. */
  private readonly byClient = new Map<number, number[]>();
  /** Per struct, its position in its client's {@link byClient} list. */
  private readonly clientPosition: number[] = [];
  /** Per client, the struct holding each first and last clock: what IDs name. */
  private readonly atClock = new Map<number, Map<number, number>>();
  private readonly deferred: number[] = [];
  private resolution: Generator<void, void, void> | null = null;
  /** Per owner, the indexes of the structs it owns. */
  private readonly ownerStructs = new Map<Owner, number[]>();
  private readonly storeRoles = new Map<Y.Item, ItemRole>();
  private readonly pagesRoot: Y.Map<unknown>;
  private ds: DeleteSet | null = null;
  private assignment: Generator<void, void, void> | null = null;
  private assigned = false;
  private readonly deletes = new Map<Owner, Deletes>();
  private readonly ownerless: Deletes = { ranges: [], clocks: 0 };
  private readonly removed: RemovedNodesByPage = new Map();
  private readonly removedOwners = new Set<Owner>();
  private removedEntries = 0;
  /** Owners whose deletes are applied. */
  private readonly spent = new Set<Owner>();
  private applied: Uint8Array | null = null;
  private readonly clientNext = new Map<number, number>();
  private position = 0;
  private tail: TailPlan | null = null;

  private readonly ydoc: Y.Doc;
  private readonly reader: ReturnType<typeof Y.createUpdateReader>;

  constructor(ydoc: Y.Doc, reader: ReturnType<typeof Y.createUpdateReader>) {
    this.ydoc = ydoc;
    this.reader = reader;
    this.pagesRoot = ydoc.getMap(PAGES);
  }

  get structCount(): number {
    return this.structs.length;
  }

  /**
   * Whether the update deletes many nodes or at least `minStructs` clocks of
   * nodes, or cannot be told within a budget proportional to `minStructs`.
   * Read whole first.
   */
  deletesMuch(minStructs: number): boolean {
    if (!this.assignDeletes(minStructs * SCAN_STRUCTS_PER_APPLIED)) return true;
    if (this.removedEntries >= REMOVAL_ROOTS_MIN_NODES) return true;
    let clocks = 0;
    for (const deletes of this.deletes.values()) {
      clocks += deletes.clocks;
      if (clocks >= minStructs) return true;
    }
    return false;
  }

  next(minStructs: number): WorkspaceUpdatePart | null {
    const part = this.nextPart(minStructs);
    const apply = part?.apply;
    if (!apply) return part;
    // Observers see several transactions; each says which write it belongs to.
    return {
      ...part,
      apply: (origin) =>
        transactPartOfWrite(this.ydoc, this, origin, () => apply(origin)),
    };
  }

  private nextPart(minStructs: number): WorkspaceUpdatePart | null {
    if (!this.read(minStructs * READ_STRUCTS_PER_APPLIED)) return {};
    if (!this.assignDeletes(minStructs * SCAN_STRUCTS_PER_APPLIED)) return {};
    this.applied ??= new Uint8Array(this.structs.length);
    while (this.position < this.structs.length && this.applied[this.position])
      this.position += 1;
    if (this.position < this.structs.length)
      return this.nextStructPart(minStructs);
    this.tail ??= new TailPlan(this.ydoc, this);
    return this.tail.next(minStructs);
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
      this.clientPosition.push(indexes.length);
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
      else this.noteOwner(role, index);
    }
    const ds = this.reader.deleteSet();
    if (!ds) return false;
    this.ds = ds;
    this.resolution = this.resolveDeferred();
    return this.read(max);
  }

  private noteOwner(role: ItemRole, index: number): void {
    if (role.owner === undefined) return;
    const indexes = this.ownerStructs.get(role.owner);
    if (indexes) indexes.push(index);
    else this.ownerStructs.set(role.owner, [index]);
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
      this.noteOwner(role, index);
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
    if (!(struct instanceof Y.Item) || typeof struct.parent === 'string')
      return undefined;
    const id =
      struct.parent instanceof Y.ID
        ? struct.parent
        : (struct.origin ?? struct.rightOrigin);
    return id ? this.pendingIndexOf(id) : undefined;
  }

  /** Index of the struct in this update holding `id`, when the document lacks it. */
  private pendingIndexOf(id: Y.ID): number | undefined {
    if (id.clock < Y.getState(this.ydoc.store, id.client)) return undefined;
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
    if (typeof parent === 'string') {
      if (struct.parentSub === null) return OTHER;
      return parent === PAGES
        ? { owner: entryOwner(PAGES, struct.parentSub), kind: 'page' }
        : { owner: entryOwner(parent, struct.parentSub), kind: 'other' };
    }
    if (parent instanceof Y.ID) {
      const container = this.roleOfId(parent);
      if (container === PENDING) return PENDING;
      if (struct.parentSub !== null) {
        if (container.kind === 'nodes')
          return { owner: nodeOwner(struct.parentSub), kind: 'node' };
        if (container.kind === 'page' && struct.parentSub === NODES)
          return { owner: container.owner, kind: 'nodes' };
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
    if (sibling.kind === 'other')
      return sibling.owner !== undefined ? sibling : OTHER;
    return { owner: sibling.owner, kind: sibling.kind };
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
    if (parent === this.pagesRoot && item.parentSub !== null)
      role = { owner: undefined, kind: 'page' };
    else if (
      item.content instanceof Y.ContentType &&
      pageOfNodes(this.pagesRoot, item.content.type) !== undefined
    )
      role = { owner: undefined, kind: 'nodes' };
    else if (
      item.parentSub !== null &&
      pageOfNodes(this.pagesRoot, parent) !== undefined
    )
      role = { owner: nodeOwner(item.parentSub), kind: 'node' };
    else {
      for (let entry: Y.Item | null = item; entry;) {
        const container = entry.parent as Y.AbstractType<unknown>;
        if (entry.parentSub !== null) {
          if (
            entry !== item &&
            pageOfNodes(this.pagesRoot, container) !== undefined
          ) {
            role = { owner: nodeOwner(entry.parentSub), kind: 'other' };
            break;
          }
          const root = container._item ? undefined : this.rootName(container);
          if (root !== undefined && container !== this.pagesRoot) {
            role = { owner: entryOwner(root, entry.parentSub), kind: 'other' };
            break;
          }
        }
        entry = container._item;
      }
    }
    this.storeRoles.set(item, role);
    return role;
  }

  private rootNames: Map<unknown, string> | null = null;

  private rootName(type: unknown): string | undefined {
    if (!this.rootNames) {
      this.rootNames = new Map();
      for (const [name, root] of this.ydoc.share)
        this.rootNames.set(root, name);
    }
    return this.rootNames.get(type);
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

  private assign(
    owner: Owner | undefined,
    client: number,
    clock: number,
    len: number,
  ): void {
    let deletes =
      owner === undefined ? this.ownerless : this.deletes.get(owner);
    if (!deletes) {
      deletes = { ranges: [], clocks: 0 };
      this.deletes.set(owner!, deletes);
    }
    deletes.clocks += len;
    // Struct by struct, a deleted run is many adjacent ranges: one range.
    const last = deletes.ranges[deletes.ranges.length - 1];
    if (last && last[0] === client && last[1] + last[2] === clock)
      last[2] += len;
    else deletes.ranges.push([client, clock, len]);
  }

  /** Note `entry`, a node entry the update deletes, when it is the live one. */
  private noteRemoved(entry: Y.Item, owner: Owner): void {
    // A node the update also writes (moved, created again) is not removed.
    if (this.ownerStructs.has(owner)) return;
    if (entry.deleted || entry.parentSub === null) return;
    const pageId = pageOfNodes(this.pagesRoot, entry.parent);
    if (pageId === undefined) return;
    const nodes = entry.parent as Y.Map<unknown>;
    if (nodes._map.get(entry.parentSub) !== entry) return;
    let page = this.removed.get(pageId);
    if (!page) {
      page = new Map();
      this.removed.set(pageId, page);
    }
    if (page.has(entry.parentSub)) return;
    const node = (entry.content as Y.ContentType).type as Y.Map<unknown>;
    page.set(entry.parentSub, {
      owner,
      get parentId() {
        return readHierarchyParent(node);
      },
    });
    this.removedOwners.add(owner);
    this.removedEntries += 1;
  }

  /**
   * Walks the deleted ranges by clock. Any transaction may split, merge or
   * append the document's structs while this is suspended, so nothing read
   * from them survives a suspension: every one invalidates the cursor.
   */
  private *deleteAssignment(): Generator<void, void, void> {
    const store = this.ydoc.store;
    const meter = new Meter();
    for (const [client, ranges] of this.ds!.clients) {
      const indexes = this.byClient.get(client);
      const cursor = new StoreCursor(store, client);
      for (const { clock, len } of ranges) {
        const end = clock + len;
        let at = clock;
        // An update carries its whole delete set. What the document already
        // deleted (or collected) is no work and must not size the update, so
        // walking it is charged at a discount: bounded, but not the verdict.
        let held = true;
        while (at < Math.min(end, cursor.state())) {
          const struct = cursor.structAt(at);
          const stop = Math.min(
            end,
            cursor.state(),
            struct.id.clock + struct.length,
          );
          if (!struct.deleted) {
            held = false;
            const role =
              struct instanceof Y.Item ? this.storeRole(struct) : OTHER;
            if (role.kind === 'node' && struct.id.clock === at)
              this.noteRemoved(struct as Y.Item, role.owner!);
            this.assign(role.owner, client, at, stop - at);
          }
          at = stop;
          meter.charge(1 + cursor.takeSearchCost(), struct.deleted);
          if (meter.due()) {
            yield;
            cursor.invalidate();
          }
        }
        meter.charge(1, held && at === end);
        if (meter.due()) {
          yield;
          cursor.invalidate();
        }
        if (indexes && at < end) {
          // This update's own structs: never changed by a transaction.
          let index = findStructPosition(this.structs, indexes, at);
          for (; index < indexes.length && at < end; index += 1) {
            meter.charge(1);
            if (meter.due()) {
              yield;
              cursor.invalidate();
            }
            const struct = this.structs[indexes[index]!]!;
            if (struct.id.clock > at) break;
            const stop = Math.min(end, struct.id.clock + struct.length);
            this.assign(
              this.roles[indexes[index]!]?.owner,
              client,
              at,
              stop - at,
            );
            at = stop;
          }
        }
        if (at < end) this.assign(undefined, client, at, end - at);
      }
    }
  }

  /**
   * The next structs, from the first not yet applied: with everything of every
   * node they touch, and everything they refer to that the document lacks,
   * with each client's earlier structs, since a client integrates in order.
   */
  private nextStructPart(minStructs: number): WorkspaceUpdatePart {
    const applied = this.applied!;
    const chosen: number[] = [];
    const owners: Owner[] = [];
    const stack: number[] = [];
    const want = (index: number) => {
      if (applied[index]) return;
      applied[index] = 1;
      chosen.push(index);
      stack.push(index);
    };
    while (chosen.length < minStructs) {
      while (this.position < this.structs.length && applied[this.position])
        this.position += 1;
      if (this.position >= this.structs.length) break;
      want(this.seedFrom(this.position));
      while (stack.length > 0) {
        const index = stack.pop()!;
        const struct = this.structs[index]!;
        const client = struct.id.client;
        const clientIndexes = this.byClient.get(client)!;
        let next = this.clientNext.get(client) ?? 0;
        for (; next < this.clientPosition[index]!; next += 1)
          want(clientIndexes[next]!);
        while (next < clientIndexes.length && applied[clientIndexes[next]!])
          next += 1;
        this.clientNext.set(client, next);
        if (struct instanceof Y.Item) {
          for (const id of [struct.parent, struct.origin, struct.rightOrigin]) {
            if (!(id instanceof Y.ID)) continue;
            const dependency = this.pendingIndexOf(id);
            if (dependency !== undefined) want(dependency);
          }
        }
        const owner = this.roles[index]?.owner;
        if (owner !== undefined && !this.spent.has(owner)) {
          this.spent.add(owner);
          owners.push(owner);
          for (const owned of this.ownerStructs.get(owner) ?? []) want(owned);
        }
      }
    }
    chosen.sort((a, b) => a - b);
    const structs = chosen.map((index) => this.structs[index]!);
    const ds = Y.createDeleteSet();
    let clocks = 0;
    for (const owner of owners) {
      const deletes = this.deletes.get(owner);
      if (!deletes) continue;
      for (const range of deletes.ranges) addRange(ds, range);
      clocks += deletes.clocks;
    }
    const ydoc = this.ydoc;
    const size = structs.length + clocks;
    // A node written early and again late takes everything between with it.
    if (size > minStructs * OVERSIZED_PART_FACTOR) {
      const total = this.structs.length;
      devTrace('workspace.update-part-oversized', () => ({
        requested: minStructs,
        structs: structs.length,
        size,
        totalStructs: total,
        verdict: structs.length === total ? 'whole-update' : 'oversized',
      }));
    }
    return {
      apply: (origin) => Y.applyUpdateStructs(ydoc, structs, ds, origin),
      size,
    };
  }

  /**
   * Where a part should start to take `index`: a struct that waits on nothing
   * unapplied. An update lists clients from the highest id, so the first
   * struct may wait on the end of a lower client's run; starting from that
   * client's next struct takes its run part by part instead of all at once.
   * A cycle between clients starts at `index` and takes what it needs.
   */
  private seedFrom(index: number): number {
    const applied = this.applied!;
    const seen = new Set<number>();
    for (let seed = index; ;) {
      const struct = this.structs[seed]!;
      let waitsOn: number | undefined;
      if (struct instanceof Y.Item)
        for (const id of [struct.parent, struct.origin, struct.rightOrigin]) {
          if (!(id instanceof Y.ID)) continue;
          const dependency = this.pendingIndexOf(id);
          if (dependency !== undefined && !applied[dependency]) {
            waitsOn = dependency;
            break;
          }
        }
      if (waitsOn === undefined) return seed;
      if (seen.has(seed)) return index;
      seen.add(seed);
      const client = this.structs[waitsOn]!.id.client;
      const clientIndexes = this.byClient.get(client)!;
      let next = this.clientNext.get(client) ?? 0;
      while (applied[clientIndexes[next]!]) next += 1;
      this.clientNext.set(client, next);
      seed = clientIndexes[next]!;
    }
  }

  /** For the tail: what is left once every struct is applied. */
  tailState() {
    return {
      deletes: this.deletes,
      ownerless: this.ownerless,
      removed: this.removed,
      removedOwners: this.removedOwners,
      manyRemoved: this.removedEntries >= REMOVAL_ROOTS_MIN_NODES,
      spent: this.spent,
    };
  }
}

/**
 * What the update deletes from nodes it writes nothing into, once its structs
 * are applied: first the nodes it edits, node by node; then the nodes it
 * removes, children first, by parent links read as that order is built (once
 * structs that may move a child out of a removed subtree are applied); then
 * what lies outside every node.
 */
class TailPlan {
  private readonly ydoc: Y.Doc;
  private readonly state: ReturnType<UpdateParts['tailState']>;
  private readonly edits: Iterator<[Owner, Deletes]>;
  private editsDone = false;
  private ordering: Generator<void, RemovalOrder, void> | null = null;
  private order: RemovalOrder | null = null;
  private orderAt = 0;
  private rootsSent = false;
  private ownerlessAt = 0;
  private ownerlessOffset = 0;

  constructor(ydoc: Y.Doc, parts: UpdateParts) {
    this.ydoc = ydoc;
    this.state = parts.tailState();
    this.edits = this.state.deletes.entries();
  }

  next(minStructs: number): WorkspaceUpdatePart | null {
    const { spent } = this.state;
    const chunk = new Chunk();
    if (!this.editsDone) {
      // Owners passed over are charged too, so a call stays bounded.
      for (let visits = 0; chunk.clocks < minStructs; visits += 1) {
        if (visits >= minStructs * SCAN_STRUCTS_PER_APPLIED) break;
        const entry = this.edits.next();
        if (entry.done) {
          this.editsDone = true;
          break;
        }
        const [owner, deletes] = entry.value;
        if (spent.has(owner) || this.state.removedOwners.has(owner)) continue;
        spent.add(owner);
        chunk.add(deletes);
      }
      if (chunk.clocks > 0) return chunk.part(this.ydoc);
      if (!this.editsDone) return {};
    }
    if (this.order === null) {
      this.ordering ??= removalOrder(this.state.removed);
      for (
        let units = 0;
        units < minStructs * SCAN_STRUCTS_PER_APPLIED;
        units += SCAN_STEP
      ) {
        const progress = this.ordering.next();
        if (!progress.done) continue;
        this.order = progress.value;
        break;
      }
      if (this.order === null) return {};
    }
    const [owners, roots] = this.order;
    if (this.orderAt < owners.length) {
      for (
        let visits = 0;
        this.orderAt < owners.length && chunk.clocks < minStructs;
        visits += 1
      ) {
        if (visits >= minStructs * SCAN_STRUCTS_PER_APPLIED) break;
        const owner = owners[this.orderAt++]!;
        // A node id on two pages is one owner, removed with the first.
        if (spent.has(owner)) continue;
        spent.add(owner);
        chunk.add(this.state.deletes.get(owner)!);
      }
      if (chunk.clocks > 0) {
        // The first removal part names the roots, for a departure.
        const removedRoots =
          !this.rootsSent && this.state.manyRemoved ? roots : undefined;
        this.rootsSent = true;
        return chunk.part(this.ydoc, removedRoots);
      }
      if (this.orderAt < owners.length) return {};
    }
    // Every owner is spent by now: a struct part, an edit or a removal. What
    // lies outside every node needs no node kept whole: split by budget.
    const { ranges } = this.state.ownerless;
    while (this.ownerlessAt < ranges.length && chunk.clocks < minStructs) {
      const [client, clock, len] = ranges[this.ownerlessAt]!;
      const take = Math.min(
        len - this.ownerlessOffset,
        minStructs - chunk.clocks,
      );
      chunk.addRange([client, clock + this.ownerlessOffset, take]);
      this.ownerlessOffset += take;
      if (this.ownerlessOffset === len) {
        this.ownerlessAt += 1;
        this.ownerlessOffset = 0;
      }
    }
    return chunk.clocks > 0 ? chunk.part(this.ydoc) : null;
  }
}

/** Deletes gathered for one part. */
class Chunk {
  private readonly ds = Y.createDeleteSet();
  clocks = 0;

  add(deletes: Deletes): void {
    for (const range of deletes.ranges) addRange(this.ds, range);
    this.clocks += deletes.clocks;
  }

  addRange(range: Range): void {
    addRange(this.ds, range);
    this.clocks += range[2];
  }

  part(
    ydoc: Y.Doc,
    removedRoots?: ReadonlyMap<string, readonly string[]>,
  ): WorkspaceUpdatePart {
    const ds = this.ds;
    return {
      apply: (origin) => Y.applyUpdateStructs(ydoc, [], ds, origin),
      size: this.clocks,
      ...(removedRoots ? { removedRoots } : {}),
    };
  }
}

function addRange(ds: DeleteSet, [client, clock, len]: Range): void {
  let items = ds.clients.get(client);
  if (!items) {
    items = [];
    ds.clients.set(client, items);
  }
  items.push({ clock, len });
}

/** Position in `indexes` of the first struct ending after `clock`. */
function findStructPosition(
  structs: readonly Struct[],
  indexes: readonly number[],
  clock: number,
): number {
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
  return struct.id.clock <= clock && !(struct instanceof Y.Skip)
    ? index
    : undefined;
}

/**
 * The id of the page whose live `nodes` map `type` is, read from the document
 * as it is now: a page another write adds between parts counts for every item
 * whose role is read after that (roles already read are kept).
 */
function pageOfNodes(
  pagesRoot: Y.Map<unknown>,
  type: unknown,
): string | undefined {
  if (!(type instanceof Y.Map)) return undefined;
  const nodes = type._item;
  if (!nodes || nodes.deleted || nodes.parentSub !== NODES) return undefined;
  const page = nodes.parent instanceof Y.Map ? nodes.parent._item : null;
  if (!page || page.deleted || page.parent !== pagesRoot) return undefined;
  return page.parentSub ?? undefined;
}

/** Removed owners children first, and the topmost node ids on each page. */
type RemovalOrder = [Owner[], Map<string, string[]>];

/**
 * A node id is one owner on every page, so an owner follows its last removed
 * child on every page it is removed from.
 */
function* removalOrder(
  removed: RemovedNodesByPage,
): Generator<void, RemovalOrder, void> {
  const roots = new Map<string, string[]>();
  const parentsByOwner = new Map<Owner, Owner[]>();
  const pendingChildren = new Map<Owner, number>();
  let visits = 0;
  for (const [pageId, nodes] of removed) {
    // Each node's parent link is read once, here.
    const parents = yield* projectParentLinksInSteps(nodes, SCAN_STEP);
    const pageRoots: string[] = [];
    for (const [id, parentId] of parents) {
      if (++visits % SCAN_STEP === 0) yield;
      pendingChildren.set(id, pendingChildren.get(id) ?? 0);
      if (parentId === null) {
        pageRoots.push(id);
      } else {
        pendingChildren.set(parentId, (pendingChildren.get(parentId) ?? 0) + 1);
        const ownerParents = parentsByOwner.get(id);
        if (ownerParents) ownerParents.push(parentId);
        else parentsByOwner.set(id, [parentId]);
      }
    }
    roots.set(pageId, pageRoots);
  }
  const order: Owner[] = [];
  const ready: Owner[] = [];
  for (const [owner, children] of pendingChildren) {
    if (++visits % SCAN_STEP === 0) yield;
    if (children === 0) ready.push(owner);
  }
  for (let next = 0; next < ready.length; next += 1) {
    if (++visits % SCAN_STEP === 0) yield;
    const owner = ready[next]!;
    order.push(owner);
    pendingChildren.delete(owner);
    const parents = parentsByOwner.get(owner);
    if (!parents) continue;
    for (const parentId of parents) {
      if (++visits % SCAN_STEP === 0) yield;
      const remaining = pendingChildren.get(parentId)! - 1;
      if (remaining === 0) ready.push(parentId);
      else pendingChildren.set(parentId, remaining);
    }
  }
  // Pages that nest the same ids the other way round wait on each other.
  for (const owner of pendingChildren.keys()) {
    if (++visits % SCAN_STEP === 0) yield;
    order.push(owner);
  }
  return [order, roots];
}

/** Work counted in structs examined; a suspension falls due every step. */
class Meter {
  private spent = 0;
  private held = 0;

  /** `held`: work on what the document already holds, at a discount. */
  charge(units: number, held = false): void {
    if (held) this.held += units;
    else this.spent += units;
  }

  /** Whether a suspension is due; the caller suspends when it is. */
  due(): boolean {
    if (this.spent + this.held / HELD_SCAN_DISCOUNT < SCAN_STEP) return false;
    this.spent = 0;
    this.held = 0;
    return true;
  }
}

/** Run `steps` for about `units` of work; `true` once it is done. */
function runSteps(
  steps: Generator<void, unknown, void>,
  units: number,
): boolean {
  for (let spent = 0; spent < units; spent += SCAN_STEP)
    if (steps.next().done) return true;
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
  private searchCost = 0;
  private readonly store: Y.Doc['store'];
  private readonly client: number;

  constructor(store: Y.Doc['store'], client: number) {
    this.store = store;
    this.client = client;
  }

  invalidate(): void {
    this.structs = null;
    this.hint = -1;
  }

  /** What the searches since the last call cost; the caller charges it. */
  takeSearchCost(): number {
    const cost = this.searchCost;
    this.searchCost = 0;
    return cost;
  }

  /** The next clock of this client the document lacks. */
  state(): number {
    return this.load().known;
  }

  /** The struct holding `clock`, which must be below {@link state}. */
  structAt(clock: number): Y.Item | Y.GC {
    const structs = this.load().structs!;
    // A sorted walk asks for the struct it found last or the one after it.
    for (
      let index = this.hint;
      index >= 0 && index <= this.hint + 1 && index < structs.length;
      index += 1
    ) {
      const struct = structs[index]!;
      if (struct.id.clock <= clock && clock < struct.id.clock + struct.length) {
        this.hint = index;
        return struct;
      }
    }
    this.searchCost += Math.ceil(Math.log2(structs.length + 1));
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
