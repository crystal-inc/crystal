import type { BaseNode } from '@repo/engine/nodes';
import type { LocalSceneComponentPatch } from '@repo/engine/scene';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type {
  GeometryProjectionOptions,
  GeometryProjectionResult,
  GeometryReadView,
} from './types';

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
  /** The scene the run reads, resolved as the system reads it. */
  createRead(): GeometryReadView;
  project(
    read: GeometryReadView,
    options: GeometryProjectionOptions,
    pause: () => boolean,
  ): Generator<void, GeometryProjectionResult, void>;
  projectionOptions(): GeometryProjectionOptions;
  /**
   * The canonical writes for one patch, or `null` when a field could only
   * stay private (the run then falls back to the ordinary path).
   */
  ownedWrites(
    node: BaseNode,
    patch: NodeComponentOverride,
  ): LocalSceneComponentPatch | null | 'unchanged';
  /**
   * Whether the inputs pending for `ids` authorize publishing; `required`:
   * an id with no pending input proves nothing.
   */
  owns(
    ids: Iterable<string>,
    required: boolean,
    answers?: PermitAnswers,
  ): boolean;
  /** Whether a member's geometry depends on something no permit proves. */
  unproved(id: string): boolean;
  publish(plan: ReadonlyMap<string, LocalSceneComponentPatch>): void;
  /** The run's results are canonical now: settle the members' bookkeeping. */
  adopt(members: ReadonlySet<string>): void;
  getNode(id: string): BaseNode | undefined;
}

/** Nodes written per publish step before the cost per node is known. */
const INITIAL_PUBLISH_NODES = 128;
/** Fewest nodes one write carries: each write is a document update. */
const MIN_PUBLISH_NODES = 32;

/**
 * One landing's geometry, prepared off-screen in deadline-bounded steps: a
 * projection over the landing's members alone (its subtree is self-contained,
 * see `core/arrivalStaging`), then publication in chunks. A result the
 * ordinary path would keep private, or any diagnostic, answers `fallback`.
 */
export class StagedGeometryRun {
  private readonly host: StagedRunHost;
  readonly members: ReadonlySet<string>;
  private readonly order: readonly string[];
  private read: PinnedGeometryRead | null = null;
  private readonly steps: Generator<void, StagedRunStatus, void>;
  private publishing = false;
  private status: StagedRunStatus = 'more';
  /** The current step's deadline, read wherever the run suspends. */
  private deadline = 0;
  private checks = 0;
  private readonly pause = (): boolean =>
    (++this.checks & 7) === 0 && performance.now() >= this.deadline;
  /** Node objects as the run's own publication left them. */
  readonly published = new Map<string, BaseNode>();
  /** Members that hold an instance: their resolution reads outside the read. */
  readonly holdsInstances: boolean;

  constructor(host: StagedRunHost, order: readonly string[]) {
    this.host = host;
    this.order = order;
    this.members = new Set(order);
    this.holdsInstances = order.some(
      (id) => host.getNode(id)?.components.instance !== undefined,
    );
    this.steps = this.run();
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
    const next = this.steps.next();
    if (next.done) this.status = next.value;
    return this.status;
  }

  private *run(): Generator<void, StagedRunStatus, void> {
    this.read = new PinnedGeometryRead(this.host.createRead(), this.members);
    let deferred = false;
    const result = yield* this.host.project(
      this.read,
      {
        ...this.host.projectionOptions(),
        scopeIds: this.order,
        // Geometry read from an unanswered measurement is not published.
        onDeferredOutput: () => (deferred = true),
      },
      this.pause,
    );
    if (deferred || result.diagnostics.length > 0) return 'fallback';
    const writes: [string, LocalSceneComponentPatch][] = [];
    for (const [id, patch] of result.patches) {
      if (this.pause()) yield;
      const node = this.host.getNode(id);
      if (!this.members.has(id) || node === undefined) return 'fallback';
      const owned = this.host.ownedWrites(node, patch);
      if (owned === null || this.host.unproved(id)) return 'fallback';
      if (owned !== 'unchanged') writes.push([id, owned]);
    }
    if (writes.length > 0) {
      // Every member's inputs, and what the run read around them, must be
      // owned: any of them can be a contributor of a written field.
      const answers: PermitAnswers = new Map();
      for (const id of this.order) {
        if (this.pause()) yield;
        if (!this.host.owns([id], true, answers)) return 'fallback';
      }
      if (!this.host.owns(this.read.context, false, answers)) return 'fallback';
    }
    this.publishing = true;
    if (!(yield* this.publish(writes))) return 'fallback';
    this.host.adopt(this.members);
    return 'done';
  }

  /** Write in chunks sized to the deadline. False: authority was revoked. */
  private *publish(
    writes: readonly [string, LocalSceneComponentPatch][],
  ): Generator<void, boolean, void> {
    let cursor = 0;
    let msPerWrite = -1;
    while (cursor < writes.length) {
      const remaining = this.deadline - performance.now();
      if (msPerWrite >= 0 && remaining < msPerWrite * MIN_PUBLISH_NODES) {
        yield;
        continue;
      }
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
        if (node) this.published.set(id, node);
      }
      cursor = end;
    }
    return true;
  }
}
