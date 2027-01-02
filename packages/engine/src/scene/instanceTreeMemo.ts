import { createCacheScope } from '@repo/shared';
import * as Y from 'yjs';
import { textBodyRevision } from '../nodes/text/textBody';
import type { BaseNode } from '../nodes/types';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { SceneGraphLike } from './SceneGraphLike';
import type {
  InstanceOccurrence,
  ResolveInstanceTreeResult,
} from './resolvedInstanceTree';
import { builtTextBody, lazyTextBodySource } from './shadow';

/** All a resolution reads from the page that holds the instance. */
export type InstanceTreeGraph = Pick<SceneGraphLike, 'getNode'>;

/**
 * The layers of one kind of instance, remembered with every read that found
 * them.
 *
 * Laying them out is a pure function of the kind and of what the walk reads:
 * component-index and source-scene calls, and the caller's layout projection.
 * Replaying those reads against another view and getting the same answers
 * back proves the walk would find the same layers there, whatever kind of
 * view it is (canonical, settled, effective, pinned), so they are reused
 * instead of laid out again.
 */
export interface InstanceTreeMemoEntry {
  readonly reads: readonly RecordedRead[];
  /** Every text body the reads returned, at the revision the walk read. */
  readonly bodies: ReadonlyMap<Y.XmlFragment, number>;
  readonly occurrence: InstanceOccurrence;
  /** Work units the walk charged, and the most it needed admitted at once. */
  readonly charged: number;
  readonly peak: number;
  /** `null` where the layers serve one instance alone. */
  readonly use: KindUse | null;
}

/** The instances known to show one remembered answer of a kind. */
interface KindUse {
  readonly kindKey: string;
  instances: number;
}

/** What a tree takes from its instance beside the layers of its kind. */
export interface InstancePlacementRead {
  readonly pageId: string;
  readonly root: BaseNode;
  readonly parentLayout: unknown;
  readonly parentWorld: unknown;
}

/** One instance's tree: its kind's layers, placed where the instance stands. */
interface PlacedInstance {
  readonly read: InstancePlacementRead;
  readonly entry: InstanceTreeMemoEntry;
  readonly result: ResolveInstanceTreeResult;
}

/** What a reader sees the canvas through. */
export interface InstanceTreeView {
  readonly graph: InstanceTreeGraph;
  readonly components: ComponentIndexReader;
  readonly projectLayoutNode?: OccurrenceLayoutProjector;
}

/** A pure intrinsic-size projection of an occurrence's layers. */
export interface OccurrenceLayoutProjector {
  (
    node: BaseNode,
    occurrenceKey: number,
    sourceNode: BaseNode,
    instanceId: string,
  ): BaseNode;
  /**
   * `instanceId` has the layers projected for `likeInstanceId` in this view.
   * A projector that keeps a record per instance notes the same for both.
   */
  adopt?(instanceId: string, likeInstanceId: string): void;
}

type RecordedRead =
  | {
      readonly on: 'components';
      readonly method: PropertyKey;
      readonly args: readonly unknown[];
      readonly result: unknown;
      /** A source scene the result carried, recorded under this slot. */
      readonly sceneSlot?: number;
    }
  | {
      readonly on: 'scene';
      readonly slot: number;
      readonly method: PropertyKey;
      readonly args: readonly unknown[];
      readonly result: unknown;
    }
  | {
      readonly on: 'alternates';
      readonly factory: number;
      readonly args: readonly unknown[];
      readonly result: readonly unknown[];
    }
  | {
      readonly on: 'layout';
      readonly args: Parameters<OccurrenceLayoutProjector>;
      readonly result: BaseNode;
    };

const identityLayout: OccurrenceLayoutProjector = (node) => node;

/** What a recorded `resolveComponentSet` answer is compared by. */
interface ResolvedSetRead {
  readonly node: unknown;
  readonly address: unknown;
  readonly scene?: SceneGraphLike;
}

const MISMATCH = Symbol('instance-tree-memo.mismatch');

/** A walk recording more reads than this is not remembered. */
const MAX_RECORDED_READS = 50_000;
/** Placed instances remembered at once; the least recently stored goes first. */
const MAX_PLACED = 512;
/** What one pass may add to the placed instances, and to the kinds. */
const MAX_PASS_ADDITIONS = 256;
/**
 * Kinds one pass may claim: it records a walk only among the first of them it
 * reads. A pass over a whole scene reads the same kinds first each time, so
 * once these are remembered it records no more, however many follow.
 */
const MAX_PASS_KINDS = 512;
/** Kinds remembered at once, so that a whole scene leaves room for local work;
 * the least recently stored goes first. */
const MAX_KINDS = MAX_PASS_KINDS + 256;
/** Instances whose kinds are known. Each costs a map slot, never a tree. */
const MAX_KNOWN_USERS = 65_536;
/**
 * Answers kept per kind and per instance, the last used ones. Readers that see
 * a source differently each find their own: during a gesture one reads the
 * document, which stands still, beside one that reads every new preview.
 */
const VIEWS_KEPT = 2;

/**
 * Node → components → component → its fields: a component a view or a layout
 * projection re-created with the same values still reads the same.
 */
const READ_DEPTH = 3;

/**
 * Reads of a node, an id list or an address compare by identity first, then
 * shallowly: two views that copy an unchanged node (an effective parent
 * re-stated, a settled view with nothing to settle) still agree. Anything
 * past {@link READ_DEPTH} must be the same object, so an equal answer is
 * never assumed.
 */
function sameRead(a: unknown, b: unknown, depth = READ_DEPTH): boolean {
  if (Object.is(a, b)) return true;
  if (depth === 0 || typeof a !== 'object' || typeof b !== 'object')
    return false;
  if (a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1)
      if (!sameRead(a[i], b[i], depth - 1)) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const protoA = Object.getPrototypeOf(a);
  if (
    (protoA !== Object.prototype && protoA !== null) ||
    Object.getPrototypeOf(b) !== protoA
  )
    return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  // Two lazy text components compare their bodies by source, never building
  // one; an in-place edit is caught by the recorded body revisions.
  const source = lazyTextBodySource(a);
  const bothLazy = source !== null && lazyTextBodySource(b) !== null;
  if (bothLazy && lazyTextBodySource(b) !== source) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (bothLazy && key === 'doc') continue;
    if (
      !sameRead(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        depth - 1,
      )
    )
      return false;
  }
  return true;
}

interface Recording {
  readonly reads: RecordedRead[];
  overflow: boolean;
}

/**
 * Notes the text bodies a read returned: an in-place edit keeps the fragment,
 * so only its revision tells the tree is stale. A node carries its body in its
 * text component and nowhere else, so nothing else is searched. Builds no lazy
 * body: one the walk never read cannot have shaped the tree.
 */
function noteBodies(bodies: Map<Y.XmlFragment, number>, result: unknown): void {
  if (typeof result !== 'object' || result === null) return;
  if (Array.isArray(result)) {
    for (const item of result) noteBodies(bodies, item);
    return;
  }
  const text = (result as Partial<BaseNode>).components?.text;
  if (text === undefined) return;
  const built = builtTextBody(text);
  const body = built === null ? text.doc : built;
  // A detached fragment has no tracked revision; nothing edits it in place.
  if (body === undefined || body.doc === null || bodies.has(body)) return;
  bodies.set(body, textBodyRevision(body));
}

function push(recording: Recording, read: RecordedRead): void {
  if (recording.overflow) return;
  if (recording.reads.length >= MAX_RECORDED_READS) {
    recording.overflow = true;
    recording.reads.length = 0;
    return;
  }
  recording.reads.push(read);
}

function bodiesStand(bodies: ReadonlyMap<Y.XmlFragment, number>): boolean {
  for (const [body, revision] of bodies)
    if (textBodyRevision(body) !== revision) return false;
  return true;
}

/** `args` of a read that was a property, not a call (an absent optional
 * method included): replay compares the property itself. */
const PROPERTY: readonly unknown[] = [];

function recordingProxy<T extends object>(
  target: T,
  onCall: (method: PropertyKey, args: unknown[], result: unknown) => unknown,
): T {
  const wrapped = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property, object) as unknown;
      if (typeof value !== 'function') {
        if (typeof property === 'string')
          onCall(property, PROPERTY as unknown[], value);
        return value;
      }
      let fn = wrapped.get(property);
      if (fn === undefined) {
        fn = (...args: unknown[]) =>
          onCall(
            property,
            args,
            (value as (...a: unknown[]) => unknown).apply(object, args),
          );
        wrapped.set(property, fn);
      }
      return fn;
    },
  });
}

/** The inputs a walk reads, each passing its answers through a record. */
export function recordInstanceTreeReads<
  Input extends Omit<InstanceTreeView, 'graph'>,
>(input: Input): { readonly input: Input; readonly recording: Recording } {
  const recording: Recording = { reads: [], overflow: false };
  let scenes = 0;
  let factories = 0;
  const components = recordingProxy(
    input.components,
    (method, args, result) => {
      if (
        method === 'resolveComponentSet' &&
        result !== undefined &&
        result !== null
      ) {
        const resolved = result as ResolvedSetRead;
        const slot = scenes++;
        // The scene itself is the reader's view (a batch's projection, say):
        // its reads are recorded, never the object.
        push(recording, {
          on: 'components',
          method,
          args,
          result: { node: resolved.node, address: resolved.address },
          sceneSlot: slot,
        });
        const scene = recordingProxy(resolved.scene!, (m, a, r) => {
          push(recording, { on: 'scene', slot, method: m, args: a, result: r });
          return r;
        });
        return { ...resolved, scene };
      }
      if (
        method === 'alternateVariantLayers' &&
        args !== PROPERTY &&
        typeof result === 'function'
      ) {
        const factory = factories++;
        push(recording, { on: 'components', method, args, result: factory });
        return (...a: unknown[]) => {
          const yielded = [
            ...(result as (...x: unknown[]) => Iterable<unknown>)(...a),
          ];
          push(recording, {
            on: 'alternates',
            factory,
            args: a,
            result: yielded,
          });
          return yielded[Symbol.iterator]();
        };
      }
      push(recording, { on: 'components', method, args, result });
      return result;
    },
  );
  // An absent projection is the identity; recorded as one, so a reader that
  // does project replays the very calls the walk makes.
  const project = input.projectLayoutNode ?? identityLayout;
  const projectLayoutNode: OccurrenceLayoutProjector = (...args) => {
    const result = project(...args);
    push(recording, { on: 'layout', args, result });
    return result;
  };
  return { input: { ...input, components, projectLayoutNode }, recording };
}

/**
 * Whether replaying an entry's reads for `instanceId` against `input` gets the
 * same answers. Replays every read in its original order, layout projections
 * included, so a caller's projection sees exactly the calls the walk would
 * have made for that instance, and stops at the first that differs: everything
 * a later read was asked with follows from answers that already matched.
 */
function readsStand(
  reads: readonly RecordedRead[],
  instanceId: string,
  input: Omit<InstanceTreeView, 'graph'>,
): boolean {
  const scenes: SceneGraphLike[] = [];
  const factories: ((...a: unknown[]) => Iterable<unknown>)[] = [];
  const call = (
    target: object,
    method: PropertyKey,
    args: readonly unknown[],
  ): unknown => {
    const value = Reflect.get(target, method, target) as unknown;
    if (args === PROPERTY)
      return typeof value === 'function' ? MISMATCH : value;
    return typeof value === 'function'
      ? (value as (...a: unknown[]) => unknown).apply(target, args as unknown[])
      : MISMATCH;
  };
  for (const read of reads) {
    switch (read.on) {
      case 'components': {
        const result = call(input.components, read.method, read.args);
        if (read.sceneSlot !== undefined) {
          const resolved = result as ResolvedSetRead | undefined;
          const recorded = read.result as ResolvedSetRead;
          if (
            resolved === undefined ||
            resolved === null ||
            !sameRead(resolved.node, recorded.node) ||
            !sameRead(resolved.address, recorded.address)
          )
            return false;
          scenes[read.sceneSlot] = resolved.scene!;
        } else if (
          read.method === 'alternateVariantLayers' &&
          read.args !== PROPERTY
        ) {
          if (typeof result !== 'function') return false;
          factories[read.result as number] = result as (
            ...a: unknown[]
          ) => Iterable<unknown>;
        } else if (!sameRead(result, read.result)) return false;
        break;
      }
      case 'scene': {
        const scene = scenes[read.slot];
        if (
          scene === undefined ||
          !sameRead(call(scene, read.method, read.args), read.result)
        )
          return false;
        break;
      }
      case 'alternates': {
        const factory = factories[read.factory];
        if (
          factory === undefined ||
          !sameRead([...factory(...read.args)], read.result, READ_DEPTH + 1)
        )
          return false;
        break;
      }
      case 'layout': {
        const [node, occurrenceKey, sourceNode] = read.args;
        const project = input.projectLayoutNode ?? identityLayout;
        if (
          !sameRead(
            project(node, occurrenceKey, sourceNode, instanceId),
            read.result,
          )
        )
          return false;
        break;
      }
    }
  }
  return true;
}

function samePlacement(
  a: InstancePlacementRead,
  b: InstancePlacementRead,
): boolean {
  return (
    a.pageId === b.pageId &&
    sameRead(a.root, b.root) &&
    sameRead(a.parentLayout, b.parentLayout) &&
    sameRead(a.parentWorld, b.parentWorld)
  );
}

/** Every node id a recorded read names. */
function readNodeIds(reads: readonly RecordedRead[]): ReadonlySet<string> {
  const ids = new Set<string>();
  const note = (value: unknown): void => {
    if (typeof value === 'string') ids.add(value);
    else if (Array.isArray(value)) value.forEach(note);
    else if (typeof value === 'object' && value !== null && 'id' in value)
      note(value.id);
  };
  for (const { result } of reads) note(result);
  return ids;
}

/**
 * The view one still operation reads, with the entries already found to stand
 * in it, each beside the instance it was checked for, and those that do not.
 */
interface StillView {
  view: InstanceTreeView | null;
  readonly standing: Map<InstanceTreeMemoEntry, string>;
  readonly refused: Set<InstanceTreeMemoEntry>;
}

/** Whether a component holds this node: nothing else is read by a walk. */
function isInsideComponent(graph: InstanceTreeGraph, nodeId: string): boolean {
  for (let id: string | null = nodeId; id !== null;) {
    const node = graph.getNode(id);
    // An ancestor this view does not know may be one.
    if (node === undefined) return true;
    if (node.components.componentVariant || node.components.componentSet)
      return true;
    id = node.parentId;
  }
  return false;
}

function isSameView(a: InstanceTreeView | null, b: InstanceTreeView): boolean {
  return (
    a !== null &&
    a.graph === b.graph &&
    a.components === b.components &&
    a.projectLayoutNode === b.projectLayoutNode
  );
}

/**
 * Instance trees shared by every reader of one canvas: the layers of each
 * kind of instance once, and the trees placed from them for single instances.
 *
 * Owner: the canvas engine that hands it to its systems and serializer.
 * Validity: a kind is found by everything of the instance its layers depend
 * on (see `InstanceKind`), and stands only while replaying its reads against
 * the asking view answers the same (see {@link readsStand}). Nothing is keyed
 * on a revision, so views that differ never share layers. Capacity:
 * {@link VIEWS_KEPT} per kind and per instance, {@link MAX_KINDS} and
 * {@link MAX_PLACED}. An answer leaves as soon as no instance shows it among
 * its last {@link VIEWS_KEPT}, so an instance changed step by step does not
 * leave one behind per step. Cleared when the engine rebinds its graph,
 * disposed with the engine. Readers resolve through a
 * {@link InstanceTreeMemoPass}, one per operation.
 */
export class InstanceTreeMemo {
  private readonly cacheScope = createCacheScope();
  private readonly kinds = this.cacheScope.boundedMap<
    string,
    readonly InstanceTreeMemoEntry[]
  >(MAX_KINDS);
  private readonly instances = this.cacheScope.boundedMap<
    string,
    readonly PlacedInstance[]
  >(MAX_PLACED);
  /** The answers each instance showed last, the latest first. */
  private readonly uses = this.cacheScope.boundedMap<
    string,
    readonly KindUse[]
  >(MAX_KNOWN_USERS);
  /** Set only while {@link whileStill} runs, so it never outlives its view. */
  private still: StillView | null = null;
  private missed = 0;
  private compared = 0;

  /** Instances laid out so far because nothing remembered answered. */
  get misses(): number {
    return this.missed;
  }

  /** Remembered layers so far found to stand by replaying their reads. */
  get comparisons(): number {
    return this.compared;
  }

  /** Begin one operation's reads: a frame's index update, a wire batch. */
  pass(): InstanceTreeMemoPass {
    return new InstanceTreeMemoPass(this);
  }

  /**
   * Run a synchronous read of many instances during which nothing they read
   * changes. What was found to stand once then stands for every instance of
   * its kind, so a component's layers are compared once instead of once per
   * instance. {@link changed} names an exception.
   */
  whileStill<T>(read: () => T): T {
    if (this.still !== null) return read();
    this.still = { view: null, standing: new Map(), refused: new Set() };
    try {
      return read();
    } finally {
      this.still = null;
    }
  }

  /** The still view answers differently for this node from now on. */
  changed(nodeId: string): void {
    const { still } = this;
    if (still === null || still.view === null) return;
    if (!isInsideComponent(still.view.graph, nodeId)) return;
    const { standing, refused } = still;
    refused.clear();
    for (const entry of standing.keys())
      if (this.nodeIdsOf(entry).has(nodeId)) standing.delete(entry);
  }

  private readonly nodeIds = new WeakMap<
    InstanceTreeMemoEntry,
    ReadonlySet<string>
  >();

  private nodeIdsOf(entry: InstanceTreeMemoEntry): ReadonlySet<string> {
    let ids = this.nodeIds.get(entry);
    if (ids === undefined) {
      ids = readNodeIds(entry.reads);
      this.nodeIds.set(entry, ids);
    }
    return ids;
  }

  private stands(
    entry: InstanceTreeMemoEntry,
    instanceId: string,
    view: InstanceTreeView,
    components: ComponentIndexReader,
  ): boolean {
    const still = this.stillIn(view);
    const like = still?.standing.get(entry);
    if (like !== undefined) {
      if (like !== instanceId)
        view.projectLayoutNode?.adopt?.(instanceId, like);
      return true;
    }
    if (still?.refused.has(entry)) return false;
    if (
      !bodiesStand(entry.bodies) ||
      !readsStand(entry.reads, instanceId, { ...view, components })
    ) {
      still?.refused.add(entry);
      return false;
    }
    still?.standing.set(entry, instanceId);
    this.compared += 1;
    return true;
  }

  /** What is known of `view` while nothing changes; `null` outside such a
   * read. */
  private stillIn(view: InstanceTreeView): StillView | null {
    const { still } = this;
    if (still === null) return null;
    if (!isSameView(still.view, view)) {
      still.view = view;
      still.standing.clear();
      still.refused.clear();
    }
    return still;
  }

  /** `instanceId` shows `entry` now; what only it showed before may leave. */
  private showing(instanceId: string, { use }: InstanceTreeMemoEntry): void {
    if (use === null) return;
    const shown = this.uses.get(instanceId) ?? [];
    if (shown[0] === use) return;
    const others = shown.filter((other) => other !== use);
    if (others.length === shown.length) use.instances += 1;
    this.uses.set(instanceId, [use, ...others.slice(0, VIEWS_KEPT - 1)]);
    for (const left of others.slice(VIEWS_KEPT - 1)) {
      left.instances -= 1;
      if (left.instances === 0) this.forgetKind(left);
      dropKept(this.instances, instanceId, ({ entry }) => entry.use === left);
    }
  }

  private forgetKind(use: KindUse): void {
    dropKept(this.kinds, use.kindKey, (entry) => entry.use === use);
  }

  /** The tree remembered for this very instance, if `view` reads it the same. */
  placed(
    instanceId: string,
    read: InstancePlacementRead,
    view: InstanceTreeView,
    components: ComponentIndexReader,
  ): PlacedInstance | undefined {
    const found = findKept(
      this.instances,
      instanceId,
      (known) =>
        samePlacement(known.read, read) &&
        this.stands(known.entry, instanceId, view, components),
    );
    if (found !== undefined) this.showing(instanceId, found.entry);
    return found;
  }

  /** The layers remembered for this kind, if `view` reads them the same. */
  lookup(
    kindKey: string,
    instanceId: string,
    view: InstanceTreeView,
    components: ComponentIndexReader,
  ): InstanceTreeMemoEntry | undefined {
    const found = findKept(this.kinds, kindKey, (entry) =>
      this.stands(entry, instanceId, view, components),
    );
    if (found !== undefined) this.showing(instanceId, found);
    return found;
  }

  /** Count one instance laid out. */
  miss(): void {
    this.missed += 1;
  }

  /**
   * Remember the layers just found for `instanceId`; the kind's older ones
   * stay for another view. Without a key they serve this instance alone.
   */
  store(
    kindKey: string | null,
    instanceId: string,
    view: InstanceTreeView,
    found: Omit<InstanceTreeMemoEntry, 'reads' | 'bodies' | 'use'>,
    recording: Recording,
  ): InstanceTreeMemoEntry | undefined {
    if (this.cacheScope.disposed || recording.overflow) return undefined;
    // Noted once the walk is done: only bodies it actually read are built.
    const bodies = new Map<Y.XmlFragment, number>();
    for (const read of recording.reads) noteBodies(bodies, read.result);
    const use = kindKey === null ? null : { kindKey, instances: 0 };
    const entry = { ...found, reads: recording.reads, bodies, use };
    if (kindKey !== null) keepNewest(this.kinds, kindKey, entry);
    this.stillIn(view)?.standing.set(entry, instanceId);
    this.showing(instanceId, entry);
    return entry;
  }

  /** Remember an instance's tree beside the layers it was placed from. */
  place(instanceId: string, placed: PlacedInstance): void {
    if (this.cacheScope.disposed) return;
    keepNewest(this.instances, instanceId, placed);
  }

  clear(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}

/** Read many instances of a scene that does not change meanwhile. */
export function readStillInstances<T>(
  memo: InstanceTreeMemo | undefined,
  read: () => T,
): T {
  return memo === undefined ? read() : memo.whileStill(read);
}

type KeptAnswers<Value> = Pick<
  Map<string, readonly Value[]>,
  'get' | 'set' | 'delete'
>;

/** The answer that fits, moved ahead of the ones not used since. */
function findKept<Value>(
  map: KeptAnswers<Value>,
  key: string,
  fits: (value: Value) => boolean,
): Value | undefined {
  const kept = map.get(key);
  const found = kept?.find(fits);
  if (kept !== undefined && found !== undefined && found !== kept[0])
    map.set(key, [found, ...kept.filter((value) => value !== found)]);
  return found;
}

/** Forget the answers of `key` that are not wanted any more. */
function dropKept<Value>(
  map: KeptAnswers<Value>,
  key: string,
  unwanted: (value: Value) => boolean,
): void {
  const kept = map.get(key);
  if (kept === undefined || !kept.some(unwanted)) return;
  const left = kept.filter((value) => !unwanted(value));
  if (left.length === 0) map.delete(key);
  else map.set(key, left);
}

function keepNewest<Value>(
  map: KeptAnswers<Value>,
  key: string,
  value: Value,
): void {
  const kept = map.get(key) ?? [];
  map.delete(key);
  map.set(key, [value, ...kept.slice(0, VIEWS_KEPT - 1)]);
}

/**
 * The reads one operation makes through a canvas's {@link InstanceTreeMemo}.
 *
 * Remembering pays only when something is read again before it leaves the
 * memo. A few instances are; a scan of more than the memo holds would evict
 * each entry just before returning to it, and pay to record every one. So a
 * pass records at most {@link MAX_PASS_ADDITIONS} walks, all among the first
 * {@link MAX_PASS_KINDS} kinds it reads, and places its first instances only.
 * Later reads still reuse what is remembered and otherwise walk unrecorded. The
 * rule counts what the operation reads, never what the document holds.
 */
export class InstanceTreeMemoPass {
  readonly memo: InstanceTreeMemo;
  private reads = 0;
  private kindsRead = 0;
  private recorded = 0;

  constructor(memo: InstanceTreeMemo) {
    this.memo = memo;
  }

  /** Count one instance read: whether its tree is worth keeping. */
  read(): boolean {
    this.reads += 1;
    return this.reads <= MAX_PASS_ADDITIONS;
  }

  placed(
    ...args: Parameters<InstanceTreeMemo['placed']>
  ): ReturnType<InstanceTreeMemo['placed']> {
    const { comparisons } = this.memo;
    const found = this.memo.placed(...args);
    if (this.memo.comparisons > comparisons) this.kindsRead += 1;
    return found;
  }

  lookup(
    ...args: Parameters<InstanceTreeMemo['lookup']>
  ): ReturnType<InstanceTreeMemo['lookup']> {
    const { comparisons } = this.memo;
    const found = this.memo.lookup(...args);
    if (this.memo.comparisons > comparisons) this.kindsRead += 1;
    return found;
  }

  /** Count one walk: whether it is worth recording. */
  walk(): boolean {
    this.memo.miss();
    this.kindsRead += 1;
    if (this.kindsRead > MAX_PASS_KINDS || this.recorded >= MAX_PASS_ADDITIONS)
      return false;
    this.recorded += 1;
    return true;
  }
}
