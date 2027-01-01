import { createCacheScope } from '@repo/shared';
import * as Y from 'yjs';
import { textBodyRevision } from '../nodes/text/textBody';
import type { BaseNode } from '../nodes/types';
import type { ComponentIndexReader } from './ComponentIndexReader';
import type { SceneGraphLike } from './SceneGraphLike';
import { builtTextBody, lazyTextBodySource } from './shadow';

/** All a resolution reads from the page that holds the instance. */
export type InstanceTreeGraph = Pick<SceneGraphLike, 'getNode'>;

/**
 * One instance resolution, remembered with every read it made.
 *
 * A resolution is a pure function of what it reads: graph and component-index
 * calls, and the caller's layout projection. Replaying those reads against
 * another view and getting the same answers back proves the walk would build
 * the same tree there, whatever kind of view it is (canonical, settled,
 * effective, pinned), so the tree is reused instead of walked again.
 */
export interface InstanceTreeMemoEntry<Result> {
  readonly pageId: string;
  readonly reads: readonly RecordedRead[];
  /** Every text body the reads returned, at the revision the walk read. */
  readonly bodies: ReadonlyMap<Y.XmlFragment, number>;
  readonly result: Result;
  /** Work units the walk charged, and the most it needed admitted at once. */
  readonly charged: number;
  readonly peak: number;
}

type LayoutProjector = (
  node: BaseNode,
  occurrenceKey: number,
  sourceNode: BaseNode,
  instanceId: string,
) => BaseNode;

type RecordedRead =
  | {
      readonly on: 'graph' | 'components';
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
      /** A value derived from the graph whose inputs are what counts, not
       * the nodes it was derived from (a parent's world affine). */
      readonly on: 'derived';
      readonly arg: string;
      readonly derive: (graph: InstanceTreeGraph, arg: string) => unknown;
      readonly result: unknown;
    }
  | {
      readonly on: 'layout';
      readonly args: Parameters<LayoutProjector>;
      readonly result: BaseNode;
    };

const identityLayout: LayoutProjector = (node) => node;

/** What a recorded `resolveComponentSet` answer is compared by. */
interface ResolvedSetRead {
  readonly node: unknown;
  readonly address: unknown;
  readonly scene?: SceneGraphLike;
}

const MISMATCH = Symbol('instance-tree-memo.mismatch');

/** A walk recording more reads than this is not remembered. */
const MAX_RECORDED_READS = 50_000;
/** Instances remembered at once; the least recently stored goes first. */
const MAX_INSTANCES = 512;
/**
 * Resolutions one pass may remember among its first reads. Half the capacity:
 * a pass over a whole scene repeats the same first reads each time, so it can
 * claim no more than these and leaves the rest to local work.
 */
const MAX_PASS_READS = MAX_INSTANCES / 2;
/**
 * Resolutions kept per instance. Readers that see a source differently (a
 * pinned staged read beside the settled one) each find their own instead of
 * evicting the other's.
 */
const VIEWS_PER_INSTANCE = 2;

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

/** The inputs a resolution reads, each passing its answers through a record. */
export function recordInstanceTreeReads<
  Input extends {
    readonly graph: InstanceTreeGraph;
    readonly components: ComponentIndexReader;
    readonly projectLayoutNode?: LayoutProjector;
  },
>(
  input: Input,
): {
  readonly input: Input;
  readonly recording: Recording;
  /** Read `derive(graph, arg)` from the recorded graph, as one read. */
  derive<T>(
    arg: string,
    derive: (graph: InstanceTreeGraph, arg: string) => T,
  ): T;
} {
  const recording: Recording = { reads: [], overflow: false };
  let scenes = 0;
  let factories = 0;
  const graph = recordingProxy(input.graph, (method, args, result) => {
    push(recording, { on: 'graph', method, args, result });
    return result;
  });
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
  const projectLayoutNode: LayoutProjector = (...args) => {
    const result = project(...args);
    push(recording, { on: 'layout', args, result });
    return result;
  };
  return {
    input: { ...input, graph, components, projectLayoutNode },
    recording,
    derive: (arg, derive) => {
      const result = derive(input.graph, arg);
      push(recording, {
        on: 'derived',
        arg,
        derive: derive as (graph: InstanceTreeGraph, arg: string) => unknown,
        result,
      });
      return result;
    },
  };
}

/**
 * Whether replaying an entry's reads against `input` gets the same answers.
 * Replays every read in its original order, layout projections included, so
 * a caller's projection sees exactly the calls the walk would have made, and
 * stops at the first that differs: everything a later read was asked with
 * follows from answers that already matched.
 */
function readsStand(
  reads: readonly RecordedRead[],
  input: {
    readonly graph: InstanceTreeGraph;
    readonly components: ComponentIndexReader;
    readonly projectLayoutNode?: LayoutProjector;
  },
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
      case 'graph':
        if (!sameRead(call(input.graph, read.method, read.args), read.result))
          return false;
        break;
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
      case 'derived':
        if (!sameRead(read.derive(input.graph, read.arg), read.result))
          return false;
        break;
      case 'layout':
        if (
          !sameRead(
            (input.projectLayoutNode ?? identityLayout)(...read.args),
            read.result,
          )
        )
          return false;
        break;
    }
  }
  return true;
}

/**
 * Instance resolutions shared by every reader of one canvas.
 *
 * Owner: the canvas engine that hands it to its systems and serializer.
 * Validity: an entry stands only while replaying its reads against the asking
 * view answers the same (see {@link readsStand}); nothing is keyed on a
 * revision, so views that differ never share a tree. Capacity:
 * {@link VIEWS_PER_INSTANCE} per instance id, {@link MAX_INSTANCES} ids.
 * Cleared when the engine rebinds its graph, disposed with the engine.
 * Readers resolve through a {@link InstanceTreeMemoPass}, one per operation.
 */
export class InstanceTreeMemo<Result = unknown> {
  private readonly cacheScope = createCacheScope();
  private readonly entries = this.cacheScope.boundedMap<
    string,
    readonly InstanceTreeMemoEntry<Result>[]
  >(MAX_INSTANCES);
  private missed = 0;

  /** Resolutions asked for so far that no remembered one answered. */
  get misses(): number {
    return this.missed;
  }

  /** Begin one operation's reads: a frame's index update, a wire batch. */
  pass(): InstanceTreeMemoPass<Result> {
    return new InstanceTreeMemoPass(this);
  }

  /** The remembered resolution of `instanceId` if `input` reads it the same. */
  lookup(
    instanceId: string,
    input: {
      readonly pageId: string;
      readonly graph: InstanceTreeGraph;
      readonly components: ComponentIndexReader;
      readonly projectLayoutNode?: LayoutProjector;
    },
  ): InstanceTreeMemoEntry<Result> | undefined {
    for (const entry of this.entries.get(instanceId) ?? []) {
      if (
        entry.pageId === input.pageId &&
        bodiesStand(entry.bodies) &&
        readsStand(entry.reads, input)
      )
        return entry;
    }
    this.missed += 1;
    return undefined;
  }

  /** Remember a resolution; the instance's older one stays for another view. */
  store(
    instanceId: string,
    entry: Omit<InstanceTreeMemoEntry<Result>, 'reads' | 'bodies'>,
    recording: Recording,
  ): void {
    if (this.cacheScope.disposed || recording.overflow) return;
    // Noted once the walk is done: only bodies it actually read are built.
    const bodies = new Map<Y.XmlFragment, number>();
    for (const read of recording.reads) noteBodies(bodies, read.result);
    const kept = this.entries.get(instanceId) ?? [];
    this.entries.delete(instanceId);
    this.entries.set(instanceId, [
      { ...entry, reads: recording.reads, bodies },
      ...kept.slice(0, VIEWS_PER_INSTANCE - 1),
    ]);
  }

  clear(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}

/**
 * The reads one operation makes through a canvas's {@link InstanceTreeMemo}.
 *
 * Remembering pays only when an instance is read again before it leaves the
 * memo. A few instances are; a scan of more than the memo holds would evict
 * each entry just before returning to it, and pay to record every one. So only
 * the first {@link MAX_PASS_READS} reads may remember what they resolve. Later
 * ones still reuse what is remembered and otherwise walk unrecorded. The rule
 * counts what the operation reads, never what the document holds.
 */
export class InstanceTreeMemoPass<Result = unknown> {
  private readonly memo: InstanceTreeMemo<Result>;
  private reads = 0;

  constructor(memo: InstanceTreeMemo<Result>) {
    this.memo = memo;
  }

  /** Whether the resolution just looked up is worth recording. */
  get remembers(): boolean {
    return this.reads <= MAX_PASS_READS;
  }

  lookup(
    ...args: Parameters<InstanceTreeMemo<Result>['lookup']>
  ): InstanceTreeMemoEntry<Result> | undefined {
    this.reads += 1;
    return this.memo.lookup(...args);
  }

  store(...args: Parameters<InstanceTreeMemo<Result>['store']>): void {
    this.memo.store(...args);
  }
}
