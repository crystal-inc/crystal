import type { BaseNode } from '@repo/engine/nodes';
import { flexArrivalAllocation } from './flexArrivalAllocation';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import {
  markCurrentFlexFractionalTransform,
  type GeometryOutputScope,
  type GeometryOutputTracking,
  type GeometryProjectionOptions,
  type GeometryProjectionResult,
  type GeometryReadView,
  type GeometryTransformField,
} from './types';
import { fieldQuantity, outputKey } from './causalGeometry';

/**
 * Which outputs read, through any chain of stage reads, an input no permit
 * proves or one a stage could not settle (a text measurement without an
 * answer): `GeometryOutputCollector`'s unattributed propagation, without the
 * contributor sets. Those fields stay private.
 */
class UnprovedTaint implements GeometryOutputTracking {
  private readonly unproved: (id: string) => boolean;
  private readonly unprovedIds = new Map<string, boolean>();
  /** Produced quantities (`node\0quantity`) that read an unproved input. */
  private readonly produced = new Set<string>();
  private readonly fields = new Set<string>();
  /** Nodes whose output a stage deferred. */
  readonly deferred = new Set<string>();

  constructor(unproved: (id: string) => boolean) {
    this.unproved = unproved;
  }

  isTainted(nodeId: string, field: GeometryTransformField): boolean {
    return this.fields.has(outputKey(nodeId, field));
  }

  /** One answer per inputs list within a stage, as the collector caches. */
  private answers = new WeakMap<GeometryOutputScope['inputs'], boolean>();

  baselineResource(): void {}
  beginStage(): void {
    this.answers = new WeakMap();
  }
  defer(nodeId: string): void {
    this.deferred.add(nodeId);
  }

  report(scope: GeometryOutputScope): void {
    let tainted = this.answers.get(scope.inputs);
    if (tainted === undefined) {
      tainted = false;
      for (const input of scope.inputs) {
        let unproved = this.unprovedIds.get(input.nodeId);
        if (unproved === undefined)
          this.unprovedIds.set(
            input.nodeId,
            (unproved = this.unproved(input.nodeId)),
          );
        if (
          unproved ||
          this.deferred.has(input.nodeId) ||
          this.produced.has(outputKey(input.nodeId, input.quantity))
        ) {
          tainted = true;
          break;
        }
      }
      this.answers.set(scope.inputs, tainted);
    }
    this.mark(scope.nodeId, scope.field, tainted);
  }

  unknown(nodeId: string, field: GeometryTransformField): void {
    this.mark(nodeId, field, true);
  }

  private mark(
    nodeId: string,
    field: GeometryTransformField,
    tainted: boolean,
  ): void {
    const quantity = outputKey(nodeId, fieldQuantity(field));
    const key = outputKey(nodeId, field);
    if (tainted) {
      this.produced.add(quantity);
      this.fields.add(key);
    } else {
      this.produced.delete(quantity);
      this.fields.delete(key);
    }
  }
}

/**
 * A read pinned at first use: every node, parent and child list keeps the
 * answer it gave first, so a projection suspended across frames reads one
 * scene. Non-member ids it read are its context (what can invalidate it).
 */
export class PinnedGeometryRead implements GeometryReadView {
  private readonly base: GeometryReadView;
  private readonly members: ReadonlySet<string>;
  private readonly nodes = new Map<string, BaseNode | undefined>();
  private readonly parents = new Map<string, string | null | undefined>();
  private readonly children = new Map<string, readonly string[]>();
  private rootIds: readonly string[] | null = null;
  /** Non-member ids this read answered for. */
  readonly context = new Set<string>();

  constructor(base: GeometryReadView, members: ReadonlySet<string>) {
    this.base = base;
    this.members = members;
  }

  getNode(id: string): BaseNode | undefined {
    if (this.nodes.has(id)) return this.nodes.get(id);
    const node = this.base.getNode(id);
    this.nodes.set(id, node);
    if (!this.members.has(id)) this.context.add(id);
    return node;
  }

  getParentId(id: string): string | null | undefined {
    if (this.parents.has(id)) return this.parents.get(id);
    const parentId = this.base.getParentId(id);
    this.parents.set(id, parentId);
    if (!this.members.has(id)) this.context.add(id);
    return parentId;
  }

  getChildIds(parentId: string): readonly string[] {
    let ids = this.children.get(parentId);
    if (ids === undefined) {
      ids = this.base.getChildIds(parentId);
      this.children.set(parentId, ids);
      if (!this.members.has(parentId)) this.context.add(parentId);
    }
    return ids;
  }

  getRootIds(): readonly string[] {
    return (this.rootIds ??= this.base.getRootIds());
  }
}

export type StagedRunStatus = 'more' | 'done' | 'fallback';

/** One answer per permit, shared by the checks of one run. */
export type PermitAnswers = Map<() => boolean, boolean>;

export interface StagedRunHost {
  /**
   * A fresh read of the scene, resolved as the system reads it, with the
   * projection options and unproved-input answers that belong to that read.
   */
  prepare(): {
    readonly read: GeometryReadView;
    readonly options: GeometryProjectionOptions;
    unproved(id: string): boolean;
  };
  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions,
    pause: () => boolean,
  ): Generator<void, GeometryProjectionResult, void>;
  /**
   * One patch split into canonical writes and fields that stay private: the
   * ones `isPrivate` names and any the write policy never publishes.
   */
  splitWrites(
    node: BaseNode,
    patch: NodeComponentOverride,
    isPrivate: (field: GeometryTransformField) => boolean,
  ): {
    readonly owned: LocalSceneComponentPatch | null;
    readonly unowned: LocalSceneComponentPatch | null;
  };
  /**
   * Whether the inputs pending for `ids` authorize publishing; `required`:
   * an id with no pending input proves nothing.
   */
  owns(
    ids: Iterable<string>,
    required: boolean,
    answers?: PermitAnswers,
  ): boolean;
  publish(plan: ReadonlyMap<string, LocalSceneComponentPatch>): void;
  /** Settled geometry no permit proves: the derived-background owner's. */
  keepPrivate(plan: ReadonlyMap<string, LocalSceneComponentPatch>): void;
  /**
   * The run's results are canonical now: settle the members' bookkeeping,
   * keeping the inputs of `retained` (their geometry stayed private).
   */
  adopt(members: ReadonlySet<string>, retained: ReadonlySet<string>): void;
  getNode(id: string): BaseNode | undefined;
}

/** Nodes written per publish step before the cost per node is known. */
const INITIAL_PUBLISH_NODES = 128;
/** Private geometry handed to the derived-background owner at once at most. */
const PRIVATE_BATCH = 64;
/** Fewest nodes one write carries: each write is a document update. */
const MIN_PUBLISH_NODES = 32;
/**
 * Projections of one landing at most: an instance reads its source as it is
 * stored, so sources the landing published are read again by another pass.
 */
const MAX_PASSES = 3;

/**
 * One landing's geometry, prepared off-screen in deadline-bounded steps: a
 * projection over the landing's members alone (its subtree is self-contained,
 * see `core/arrivalStaging`), then publication in chunks. What the ordinary
 * path would keep private stays private; any diagnostic answers `fallback`.
 */
export class StagedGeometryRun {
  private readonly host: StagedRunHost;
  readonly members: ReadonlySet<string>;
  private readonly order: readonly string[];
  private readonly roots: readonly string[];
  private read: PinnedGeometryRead | null = null;
  private readonly steps: Generator<void, StagedRunStatus, void>;
  private publishing = false;
  private status: StagedRunStatus = 'more';
  /** The current step's deadline, read wherever the run suspends. */
  private deadline = 0;
  /** When the current step began. */
  private stepStarted = 0;
  /**
   * Read at every suspension point: one unit between them can be a whole
   * container's Flex solve or an instance's resolution, so skipping reads let
   * a step run several of them past its deadline.
   */
  private readonly pause = (): boolean => performance.now() >= this.deadline;
  /**
   * Members' node objects as the run read or published them last: one still
   * holding that object has not changed since (a re-mark is no edit).
   */
  private readonly known = new Map<string, BaseNode>();
  /** Members that hold an instance: their resolution reads outside the read. */
  readonly holdsInstances: boolean;
  /** Those members, in order. */
  private readonly instanceIds: readonly string[];
  /** Members that hold text: a measurement may have no answer yet. */
  private readonly holdsText: boolean;

  constructor(
    host: StagedRunHost,
    order: readonly string[],
    roots: readonly string[],
  ) {
    this.host = host;
    this.order = order;
    this.roots = roots;
    this.members = new Set(order);
    const instances: string[] = [];
    let text = false;
    for (const id of order) {
      const node = host.getNode(id);
      if (node === undefined) continue;
      this.known.set(id, node);
      if (node.components.instance !== undefined) instances.push(id);
      if (node.components.text !== undefined) text = true;
    }
    this.instanceIds = instances;
    this.holdsInstances = instances.length > 0;
    this.holdsText = text;
    this.steps = this.run();
  }

  /** Whether `node` is what this run already read or wrote for `id`. */
  knows(id: string, node: BaseNode | undefined): boolean {
    return node !== undefined && this.known.get(id) === node;
  }

  get done(): boolean {
    return this.status !== 'more';
  }

  /** Whether a change to `id` (not a member) can change this run's answer. */
  reads(id: string): boolean {
    if (this.publishing) return false;
    return this.holdsInstances || this.read?.context.has(id) === true;
  }

  step(deadline: number): StagedRunStatus {
    if (this.status !== 'more') return this.status;
    this.deadline = deadline;
    this.stepStarted = performance.now();
    const next = this.steps.next();
    if (next.done) this.status = next.value;
    return this.status;
  }

  private *run(): Generator<void, StagedRunStatus, void> {
    let unowned = new Map<string, LocalSceneComponentPatch>();
    let deferred: ReadonlySet<string> = new Set();
    for (let pass = 1; ; pass += 1) {
      const outcome = yield* this.pass();
      if (outcome === 'fallback') return 'fallback';
      unowned = outcome.unowned;
      deferred = outcome.deferred;
      // Instances read their sources as stored: another pass reads what this
      // one published, until it publishes nothing.
      if (!this.holdsInstances || outcome.written === 0) break;
      if (pass >= MAX_PASSES) return 'fallback';
    }
    // In slices: every change to the overlay is diffed by the serializer.
    let batch = new Map<string, LocalSceneComponentPatch>();
    for (const [id, patch] of unowned) {
      batch.set(id, patch);
      if (batch.size >= PRIVATE_BATCH || this.pause()) {
        this.host.keepPrivate(batch);
        batch = new Map();
        if (performance.now() >= this.deadline) yield;
      }
    }
    if (batch.size > 0) this.host.keepPrivate(batch);
    // Inputs of what stays private, or still owes a measurement, stay pending:
    // the frame that settles them later may publish what they produce.
    this.host.adopt(this.members, new Set([...unowned.keys(), ...deferred]));
    return 'done';
  }

  private *pass(): Generator<
    void,
    | 'fallback'
    | {
        written: number;
        unowned: Map<string, LocalSceneComponentPatch>;
        deferred: ReadonlySet<string>;
      },
    void
  > {
    this.publishing = false;
    const prepared = this.host.prepare();
    this.read = new PinnedGeometryRead(prepared.read, this.members);
    // An instance's resolution is one unpausable walk: start each in the first
    // half of a step. Reuse those reads for the root and projection below.
    for (const id of this.instanceIds) {
      if (performance.now() >= (this.stepStarted + this.deadline) / 2) yield;
      this.read.getNode(id);
    }
    // A root in a Flex parent is laid out within the extent the parent hands it.
    const initialPatches = new Map(prepared.options.initialPatches ?? []);
    for (const id of this.roots) {
      if (this.pause()) yield;
      const parentId = this.read.getParentId(id);
      if (parentId == null || this.members.has(parentId)) continue;
      const node = this.read.getNode(id);
      const allocation = flexArrivalAllocation(this.read, id);
      if (node === undefined || allocation === null) continue;
      initialPatches.set(
        id,
        markCurrentFlexFractionalTransform({
          ...initialPatches.get(id),
          transform: { ...node.components.transform, ...allocation },
        }),
      );
    }
    // Instance geometry resolved from a source proves no authorship, and a
    // box read from an unanswered measurement is not settled: what reads
    // either stays private, as the ordinary path keeps it.
    const taint =
      this.holdsInstances || this.holdsText
        ? new UnprovedTaint((id) => prepared.unproved(id))
        : null;
    const result = yield* this.host.project(
      this.read,
      {
        ...prepared.options,
        ...(initialPatches.size > 0 ? { initialPatches } : {}),
        scopeIds: this.order,
        ...(taint ? { outputTracking: taint } : {}),
      },
      this.pause,
    );
    if (result.diagnostics.length > 0) return 'fallback';
    // Every member's inputs, and what the run read around them, must be
    // owned: any of them can be a contributor of a written field.
    // A landing this view did not author keeps it all private, as the ordinary path does.
    let authored = result.patches.size > 0;
    if (authored) {
      const answers: PermitAnswers = new Map();
      for (const id of this.order) {
        if (this.pause()) yield;
        if (!this.host.owns([id], true, answers)) {
          authored = false;
          break;
        }
      }
      if (authored && !this.host.owns(this.read.context, false, answers))
        authored = false;
    }
    const writes: [string, LocalSceneComponentPatch][] = [];
    const unowned = new Map<string, LocalSceneComponentPatch>();
    const isPrivate = (id: string) => (field: GeometryTransformField) =>
      !authored || taint?.isTainted(id, field) === true;
    for (const [id, patch] of result.patches) {
      if (this.pause()) yield;
      const node = this.host.getNode(id);
      if (!this.members.has(id) || node === undefined) return 'fallback';
      const split = this.host.splitWrites(node, patch, isPrivate(id));
      if (split.owned) writes.push([id, split.owned]);
      if (split.unowned) unowned.set(id, split.unowned);
    }
    this.publishing = true;
    if (!(yield* this.publish(writes))) return 'fallback';
    return {
      written: writes.length,
      unowned,
      deferred: taint?.deferred ?? new Set(),
    };
  }

  /** Write in chunks sized to the deadline. False: authority was revoked. */
  private *publish(
    writes: readonly [string, LocalSceneComponentPatch][],
  ): Generator<void, boolean, void> {
    let cursor = 0;
    let msPerWrite = -1;
    // The step a chunk was last written in: every step writes at least one,
    // so an estimate a slow write inflated cannot stall the landing.
    let wroteFor = -1;
    while (cursor < writes.length) {
      const remaining = this.deadline - performance.now();
      if (
        wroteFor === this.deadline &&
        remaining < msPerWrite * MIN_PUBLISH_NODES
      ) {
        yield;
        continue;
      }
      wroteFor = this.deadline;
      const count =
        msPerWrite < 0
          ? INITIAL_PUBLISH_NODES
          : Math.max(MIN_PUBLISH_NODES, Math.floor(remaining / msPerWrite));
      const end = Math.min(writes.length, cursor + count);
      const chunk = new Map(writes.slice(cursor, end));
      // Permits are revocable, and revoked together: the written nodes' own
      // answer for all of them right before each write.
      if (!this.host.owns(chunk.keys(), true)) return false;
      const started = performance.now();
      this.host.publish(chunk);
      const sample = (performance.now() - started) / chunk.size;
      // Small writes are dominated by a write's fixed cost and by collection.
      if (chunk.size >= MIN_PUBLISH_NODES)
        msPerWrite = msPerWrite < 0 ? sample : msPerWrite * 0.7 + sample * 0.3;
      for (const id of chunk.keys()) {
        const node = this.host.getNode(id);
        if (node) this.known.set(id, node);
      }
      cursor = end;
    }
    return true;
  }
}
