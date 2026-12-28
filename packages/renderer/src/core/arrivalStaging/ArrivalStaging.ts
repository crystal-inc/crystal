import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { SceneChangeFact, SceneChangeSource } from '@repo/engine/scene';
import { hasComponent, isAutoFittingContainer } from '@repo/engine/nodes';
import type { DirtyFlags } from '../../types';
import {
  flexAllocationIsKnown,
  flexFlowParent,
} from '../../systems/sceneGeometry/flexFlow';
import type {
  ArrivalStagingRead,
  CanvasMembershipListener,
  BeginDepartureOptions,
  BeginLandingOptions,
  DepartureHandle,
  LandingHandle,
  LandingOutcome,
  LandingPhase,
  LandingPort,
  LandingProgress,
  LandingPreparer,
  LandingSource,
  StagedGeometryPort,
} from './types';

const ALL_SENTINEL = '__all__';

/** What a frame stages: everything large, or (a settle) only scope claims. */
export type ArrivalAdmission = 'all' | 'claimed';
const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Smallest arrival staged without an explicit scope. Calibrate with the perf
 * harness: an arrival below it must itself fit one frame.
 */
export const LANDING_MIN_NODES = 400;
/**
 * The same for content a peer or an agent adds into a Flex parent (a section
 * added to a screen), weighed in nodes: geometry, delta and spatial cost about 0.15 ms a
 * node on a desktop, so this is about 10 ms of work. Its siblings move when it
 * shows, so it is the arrival most worth showing at once.
 */
export const FLEX_LANDING_MIN_WEIGHT = 64;
/**
 * What one instance weighs against that, in nodes: its tree is resolved for
 * every reader (about 1.4 ms each, measured on 30 component rows).
 */
const INSTANCE_WEIGHT = 10;
/** The label a paste's landing carries, so the product can say what is coming. */
export const PASTE_LANDING_LABEL = 'Paste';
/** TypeScript time a frame may spend sending staged nodes to render-core. */
export const LANDING_BUDGET_MS = 5;
/** The same while a gesture is in flight: the gesture keeps the frame. */
export const LANDING_GESTURE_BUDGET_MS = 1.5;
/** TypeScript time a frame may spend preparing a landing's geometry. */
export const LANDING_GEOMETRY_BUDGET_MS = 6;
/** Restarts (a member changed mid-way) before the ordinary path takes over. */
export const LANDING_MAX_GEOMETRY_RESTARTS = 8;
/** Frames a reveal waits for geometry still owed (text measurement) at most. */
export const LANDING_MAX_GEOMETRY_WAIT_FRAMES = 240;

const INITIAL_MS_PER_NODE = 0.1;
const MIN_SLICE_NODES = 16;
const MAX_SLICE_NODES = 8192;

/** The graph reads staging needs. */
export interface StagingGraph {
  getNode(id: string): BaseNode | undefined;
  getChildIds(id: string): readonly string[];
}

export interface ArrivalStagingHost {
  getGraph(): StagingGraph | null;
  getActivePageId(): string | null;
  /** Whether render-core's mirror holds the node. */
  isEmitted(id: string): boolean;
  /** False while nothing may be staged (a bulk re-seed or a page streaming in). */
  canAdmit(): boolean;
  getEditingNodeId(): string | null;
  isGestureActive(): boolean;
  /** Whether scene geometry owes these nodes no deferred work (text measured over frames). */
  isGeometrySettled(ids: ReadonlySet<string>): boolean;
  requestFrame(): void;
  /** Ids the systems must see as full updates on the next live frame. */
  markNodesDirty(ids: readonly string[]): void;
  /**
   * The geometry owner that prepares a landing in bounded steps; without one,
   * a landing's members go to the systems in one frame.
   */
  getGeometry?(): StagedGeometryPort | null;
  /**
   * The displayed page's instances that draw from these component sets,
   * transitively (an instance inside a set's source draws for its own
   * instances too). Absent: no set is staged.
   */
  getComponentConsumers?(setIds: readonly string[]): Iterable<string>;
}

/** What the delta serializer asks staging, once per push. */
export interface StagedArrivalWire {
  isStaged(id: string): boolean;
  /**
   * Inside a departure (removed ids stay members until it ends): its layout is
   * off the canvas, and its end marks the survivors dirty.
   */
  isDeparting(id: string): boolean;
  /** A staged root goes on the wire invisible until its landing reveals. */
  isWireHidden(id: string): boolean;
  /** Staged nodes to send now, parents first, within this frame's budget. */
  takeSlice(): readonly string[];
  /**
   * Ids to encode with this push because their landing shows now: its roots
   * (visible at last) and anything of it not on the wire yet, parents first.
   */
  takeReveal(): readonly string[];
}

interface Departure {
  readonly roots: Set<string>;
  readonly members: Set<string>;
}

const INERT_DEPARTURE: DepartureHandle = { end: () => {} };

interface Landing {
  readonly id: number;
  readonly source: LandingSource;
  readonly label?: string;
  readonly pageId: string | null;
  readonly roots: Set<string>;
  readonly members: Set<string>;
  /** Roots the scope's writer adds; other new nodes take the ordinary path. */
  readonly claimed: Set<string>;
  /** Emission stack: popped parents first; children pushed as visited. */
  readonly pending: string[];
  /**
   * Members the next push must send whatever its budget, parents first: the
   * new parents of a member already on the wire that moved within its landing.
   */
  readonly urgent: string[];
  /** Members a slice sent after the geometry was ready; others re-encode at reveal. */
  readonly sentPrepared: Set<string>;
  ended: boolean;
  /** `end()` asked; the scope still takes this frame's arrivals, then ends. */
  closing: boolean;
  /** `cancel()` asked; whatever exists shows next frame. */
  cancelRequested: boolean;
  outcome: LandingOutcome;
  /** Whether it ever held a node off the canvas. */
  admitted: boolean;
  admittedFrame: number;
  /** The frame its geometry was ready (prepared or handed to the systems). */
  geometryFrame: number | null;
  /** Handed to the ordinary path (`inject`): the systems lay it out until it shows. */
  injected: boolean;
  /** The last frame a member changed: geometry starts on a quiet frame. */
  changedFrame: number;
  /** Whether the geometry owner was asked since the last (re)start. */
  geometryStarted: boolean;
  geometryRestarts: number;
  /** Whether every preparer answered ready on the last frame it was asked. */
  prepared: boolean;
  waitFrames: number;
  done: number;
  phase: LandingPhase;
  /** Prepared content waits for the writer's `release()`. */
  held: boolean;
  /** Held and ready on the last check: only `release()` moves it on. */
  awaitingRelease: boolean;
  resolveReady: (ready: boolean) => void;
  readonly ready: Promise<boolean>;
  readonly listeners: Set<(progress: LandingProgress) => void>;
  resolve: (outcome: LandingOutcome) => void;
  readonly settled: Promise<LandingOutcome>;
}

interface Admission {
  readonly root: string;
  readonly members: string[];
  readonly sets: string[];
}

type MutableDirty = DirtyFlags & {
  readonly nodeTouches: Map<string, Set<keyof NodeComponents>>;
};

/**
 * The single owner of landing state for one bound graph (one per
 * `RenderCoreGraphBinding`; reset on rebind). Admission happens where every
 * consumer learns what changed, the flushed `DirtyFlags`, and the one
 * predicate `isStaged` is what systems, interactions and chrome ask.
 */
export class ArrivalStaging implements ArrivalStagingRead, StagedArrivalWire {
  private readonly host: ArrivalStagingHost;
  private readonly threshold: number;
  private readonly flexThreshold: number;
  private readonly fixedSliceNodes: number | null;
  private readonly landings: Landing[] = [];
  /** Members this frame's release showed, which detection must not stage again. */
  private readonly releasedThisFrame = new Set<string>();
  private readonly memberOf = new Map<string, Landing>();
  /**
   * Nodes a peer or an agent added since the last frame. Only those take the
   * Flex path: this client's own copies show (and can be dragged) at once.
   */
  private readonly foreignArrivals = new Set<string>();
  /** Subtrees a writer is removing: off the canvas until it ends. */
  private readonly departures = new Set<Departure>();
  private readonly progressListeners = new Set<
    (progress: LandingProgress) => void
  >();
  private readonly stagingListeners = new Set<CanvasMembershipListener>();
  private readonly revealListeners = new Set<
    (rootIds: readonly string[]) => void
  >();
  private readonly departListeners = new Set<() => void>();
  private readonly departureEndListeners = new Set<
    (survivorIds: readonly string[]) => void
  >();
  private readonly preparers = new Set<LandingPreparer>();
  private nextId = 1;
  private frame = 0;
  private msPerNode = INITIAL_MS_PER_NODE;
  private lastSliceSize = 0;
  /** The slice handed out by this push: on the wire once the push encodes. */
  private readonly inFlight = new Set<string>();
  /** Released outside a frame's admission: encoded with the next push. */
  private readonly owed: string[] = [];
  private _revision = 0;
  private _arrivalRevision = 0;

  readonly port: LandingPort;

  constructor(
    host: ArrivalStagingHost,
    /** `sliceNodes` fixes the nodes sent per frame instead of timing them. */
    options: { threshold?: number; sliceNodes?: number } = {},
  ) {
    this.host = host;
    this.threshold = options.threshold ?? LANDING_MIN_NODES;
    this.flexThreshold = Math.min(this.threshold, FLEX_LANDING_MIN_WEIGHT);
    this.fixedSliceNodes = options.sliceNodes ?? null;
    this.port = {
      beginLanding: (opts) => this.beginLanding(opts),
      beginDeparture: (opts) => this.beginDeparture(opts),
      isStaged: (id) => this.isStaged(id),
      subscribe: (listener) => {
        this.progressListeners.add(listener);
        return () => this.progressListeners.delete(listener);
      },
      subscribeStaging: (listener) => this.subscribeStaging(listener),
      current: () => this.landings.map((landing) => this.progress(landing)),
      revision: () => this._revision,
    };
  }

  subscribeStaging(listener: CanvasMembershipListener): () => void {
    this.stagingListeners.add(listener);
    return () => this.stagingListeners.delete(listener);
  }

  get revision(): number {
    return this._revision;
  }

  get arrivalRevision(): number {
    return this._arrivalRevision;
  }

  isArriving(id: string): boolean {
    return this.memberOf.has(id);
  }

  get departureFilter(): ((id: string) => boolean) | undefined {
    return this.departures.size === 0 ? undefined : this.isDeparting;
  }

  readonly isDeparting = (id: string): boolean => {
    for (const departure of this.departures)
      if (departure.members.has(id)) return true;
    return false;
  };

  isStaged(id: string): boolean {
    return this.isArriving(id) || this.isDeparting(id);
  }

  get offLayout(): ((id: string) => boolean) | undefined {
    return this.departures.size === 0 &&
      this.landings.every((landing) => landing.injected)
      ? undefined
      : this.isOffLayout;
  }

  /** Departing, or arriving with geometry its own run prepares off-screen. */
  private readonly isOffLayout = (id: string): boolean =>
    this.memberOf.get(id)?.injected === false || this.isDeparting(id);

  isWireHidden(id: string): boolean {
    const landing = this.memberOf.get(id);
    if (landing !== undefined && landing.roots.has(id)) return true;
    for (const departure of this.departures) {
      if (departure.roots.has(id)) return true;
      if (!departure.members.has(id)) continue;
      const parent = this.host.getGraph()?.getNode(id)?.parentId;
      if (
        parent === null ||
        (parent !== undefined && !departure.members.has(parent))
      )
        return true;
    }
    return false;
  }

  stagedRoots(): readonly string[] {
    return this.landings.flatMap((landing) => [...landing.roots]);
  }

  departingRoots(): readonly string[] {
    return [...this.departures].flatMap((departure) => [...departure.roots]);
  }

  hasLandings(): boolean {
    return this.landings.length > 0;
  }

  onRevealed(listener: (rootIds: readonly string[]) => void): () => void {
    this.revealListeners.add(listener);
    return () => this.revealListeners.delete(listener);
  }

  onDeparted(listener: () => void): () => void {
    this.departListeners.add(listener);
    return () => this.departListeners.delete(listener);
  }

  onDepartureEnded(
    listener: (survivorIds: readonly string[]) => void,
  ): () => void {
    this.departureEndListeners.add(listener);
    return () => this.departureEndListeners.delete(listener);
  }

  addPreparer(preparer: LandingPreparer): () => void {
    this.preparers.add(preparer);
    return () => this.preparers.delete(preparer);
  }

  /** Whether the loop must keep running for staging alone. */
  needsFrames(): boolean {
    return this.landings.some(
      (landing) =>
        landing.cancelRequested ||
        landing.closing ||
        (landing.ended &&
          landing.roots.size > 0 &&
          !(landing.held && landing.awaitingRelease)),
    );
  }

  /**
   * Partition one flushed frame: keep landings in step with the changes,
   * admit new large arrivals, keep staged nodes away from the systems until
   * their geometry turn, and hand a landing's members to them once. Returns
   * the flags the systems and the serializer should see.
   */
  admit(
    flags: DirtyFlags,
    /** `claimed` on a settle: other new arrivals go in now. */
    admission: ArrivalAdmission = 'all',
  ): DirtyFlags {
    this.frame += 1;
    this.releasedThisFrame.clear();
    const graph = this.host.getGraph();
    if (graph === null) return flags;
    const dirty = flags as MutableDirty;
    if (this.departures.size > 0) this.joinDepartures(graph, dirty.nodes);
    let touched = false;
    const removedLandingNodes =
      this.memberOf.size > 0 ? new Set<string>() : undefined;
    if (removedLandingNodes)
      touched = this.maintain(graph, dirty, removedLandingNodes) || touched;
    touched = this.detect(graph, dirty, admission) || touched;
    this.foreignArrivals.clear();
    this.closeEndedScopes();
    const cancelled = this.landings.filter(
      (landing) => landing.cancelRequested,
    );
    if (cancelled.length > 0) {
      this.release(new Set(cancelled), dirty, 'cancelled');
      touched = true;
    }
    const geometry = this.host.getGeometry?.() ?? null;
    const diverted =
      this.memberOf.size > 0 ? this.divert(dirty, geometry) : EMPTY_IDS;
    touched = diverted.size > 0 || touched;
    if (geometry !== null && this.landings.length > 0)
      for (const id of geometry.noteChanges(dirty.nodes)) {
        const landing = this.landings.find((candidate) => candidate.id === id);
        if (landing !== undefined) landing.injected = true;
      }
    const deadline =
      performance.now() +
      (this.host.isGestureActive()
        ? LANDING_GESTURE_BUDGET_MS
        : LANDING_GEOMETRY_BUDGET_MS);
    for (const landing of this.landings) {
      // A landing still changing (a peer publishing its geometry, say) is
      // prepared once it holds still, not restarted on every frame.
      if (!landing.ended || landing.geometryFrame !== null) continue;
      if (this.frame <= landing.changedFrame) {
        this.host.requestFrame();
        continue;
      }
      const status =
        geometry === null ||
        landing.geometryRestarts > LANDING_MAX_GEOMETRY_RESTARTS
          ? 'fallback'
          : performance.now() >= deadline
            ? 'more'
            : geometry.step(
                landing.id,
                [...landing.roots],
                landing.members,
                deadline,
              );
      landing.geometryStarted = status === 'more';
      if (status === 'more') this.host.requestFrame();
      else if (status === 'done') {
        landing.geometryFrame = this.frame;
        this.host.requestFrame();
      } else {
        geometry?.release(landing.id);
        this.inject(graph, landing, dirty);
        touched = true;
      }
    }
    this.prepare(dirty);
    const revealedFlexParents = this.revealFlexLandings(graph, dirty);
    touched = revealedFlexParents.size > 0 || touched;
    if (!touched) return flags;
    return {
      ...flags,
      isEmpty: flags.isEmpty && dirty.nodes.size === 0,
      ...(diverted.size > 0 ? { stagedNodes: diverted } : {}),
      ...(removedLandingNodes?.size ? { removedLandingNodes } : {}),
      ...(revealedFlexParents.size ? { revealedFlexParents } : {}),
    };
  }

  /**
   * Ask every preparer, within this frame's budget, for landings whose
   * geometry is ready; asked again each frame, since a change can undo it.
   */
  private prepare(dirty: MutableDirty): void {
    if (this.preparers.size === 0 || this.landings.length === 0) return;
    for (const preparer of this.preparers) preparer.noteChanges(dirty.nodes);
    const deadline =
      performance.now() +
      (this.host.isGestureActive()
        ? LANDING_GESTURE_BUDGET_MS
        : LANDING_BUDGET_MS);
    for (const landing of this.landings) {
      if (landing.geometryFrame === null || landing.roots.size === 0) continue;
      let ready = true;
      for (const preparer of this.preparers)
        if (
          performance.now() >= deadline ||
          !preparer.prepare(
            landing.id,
            [...landing.roots],
            landing.members,
            deadline,
          )
        )
          ready = false;
      landing.prepared = ready;
      if (!ready) this.host.requestFrame();
    }
  }

  takeSlice(): readonly string[] {
    this.lastSliceSize = 0;
    this.inFlight.clear();
    const graph = this.host.getGraph();
    if (graph === null || this.landings.length === 0) return [];
    const slice: string[] = [];
    const inSlice = this.inFlight;
    const budget = this.sliceBudget();
    /** Send one member if its parent is on the wire; its children follow. */
    const send = (landing: Landing, id: string, ready: boolean): void => {
      if (this.memberOf.get(id) !== landing) return;
      if (inSlice.has(id) || this.host.isEmitted(id)) return;
      const node = graph.getNode(id);
      if (node === undefined) return;
      const parentId = node.parentId;
      // A parent not on the wire yet visits this node as its child.
      if (
        parentId !== null &&
        !inSlice.has(parentId) &&
        !this.host.isEmitted(parentId)
      )
        return;
      slice.push(id);
      inSlice.add(id);
      if (ready) landing.sentPrepared.add(id);
      landing.done += 1;
      const children = graph.getChildIds(id);
      for (let i = children.length - 1; i >= 0; i -= 1) {
        if (this.memberOf.get(children[i]!) === landing)
          landing.pending.push(children[i]!);
      }
    };
    for (const landing of this.landings) {
      const before = slice.length;
      const ready =
        landing.geometryFrame !== null && this.frame > landing.geometryFrame;
      // Owed by a member already on the wire: not held to readiness or budget.
      for (const id of landing.urgent.splice(0)) send(landing, id, ready);
      while (ready && landing.pending.length > 0 && slice.length < budget)
        send(landing, landing.pending.pop()!, true);
      if (slice.length > before) this.notify(landing);
    }
    this.lastSliceSize = slice.length;
    return slice;
  }

  /** Time the last push took; the slice is charged its share of the `records` encoded. */
  noteSliceCost(ms: number, records = 0): void {
    const nodes = this.lastSliceSize;
    this.lastSliceSize = 0;
    if (nodes < 8 || !(ms >= 0)) return;
    const perRecord = ms / Math.max(nodes, records);
    const sample = Math.min(5, Math.max(0.002, perRecord));
    this.msPerNode = this.msPerNode * 0.5 + sample * 0.5;
  }

  takeReveal(): readonly string[] {
    const shown = this.owed.splice(0);
    if (this.landings.length === 0) return shown;
    const graph = this.host.getGraph();
    for (const landing of [...this.landings]) {
      if (
        graph === null ||
        !landing.ended ||
        [...landing.roots].some((id) => flexFlowParent(graph, id) !== null) ||
        !this.readyToReveal(landing)
      )
        continue;
      this.revealPrepared(graph, landing, shown);
    }
    return shown;
  }

  /**
   * A Flex landing joins its parent's flow before the systems pass. Its last
   * hidden slice must have reached the wire in an earlier frame.
   */
  private revealFlexLandings(
    graph: StagingGraph,
    dirty: MutableDirty,
  ): ReadonlySet<string> {
    const revealedParents = new Set<string>();
    for (const landing of [...this.landings]) {
      if (!landing.ended || landing.geometryFrame === null) continue;
      const parents = new Set<string>();
      for (const id of landing.roots) {
        const parent = flexFlowParent(graph, id);
        if (parent !== null) parents.add(parent);
      }
      if (parents.size === 0 || !this.readyToReveal(landing, false)) continue;
      for (const parent of parents) {
        // The layout's child list changed in this view even if the canonical
        // graph did not change since the preceding frame.
        const touches = dirty.nodeTouches.get(parent);
        if (touches) touches.add('children');
        else if (!dirty.nodes.has(parent))
          dirty.nodeTouches.set(parent, new Set(['children']));
        dirty.nodes.add(parent);
        dirty.siblingOrderOnlyNodes?.delete(parent);
        dirty.transformPositionOnly?.delete(parent);
        revealedParents.add(parent);
      }
      this.revealPrepared(graph, landing, this.owed);
    }
    return revealedParents;
  }

  private revealPrepared(
    graph: StagingGraph,
    landing: Landing,
    shown: string[],
  ): void {
    const roots = [...landing.roots];
    // Members a slice did not send prepared (a bulk re-seed sent them early) go now.
    const missing = subtreeOrder(graph, roots, landing).filter(
      (id) => !landing.roots.has(id) && !landing.sentPrepared.has(id),
    );
    this.unstage(landing);
    landing.phase = 'revealing';
    this.notify(landing);
    shown.push(...roots, ...missing);
    for (const listener of [...this.revealListeners]) listener(roots);
    this.finish(landing, landing.outcome);
  }

  /**
   * Bring in now every landing whose writer is done (an export, a settled
   * capture); one the writer holds or still writes shows when it says so.
   */
  completeAll(): void {
    const done = this.landings.filter(isCompletable);
    if (done.length > 0) this.release(new Set(done), null, 'revealed');
  }

  /** `completeAll` for the landing staging `id` alone, if it is completable. */
  completeHolding(id: string): void {
    const landing = this.memberOf.get(id);
    if (landing !== undefined && isCompletable(landing))
      this.release(new Set([landing]), null, 'revealed');
  }

  /** Whether `completeHolding(id)` would bring a landing in now. */
  hasCompletableHolding(id: string): boolean {
    const landing = this.memberOf.get(id);
    return landing !== undefined && isCompletable(landing);
  }

  /** One causal batch of the bound graph: remembers who added each node. */
  noteChanges(
    facts: readonly SceneChangeFact[],
    source: SceneChangeSource,
  ): void {
    const foreign = source.kind === 'remote' || source.kind === 'agent';
    for (const fact of facts) {
      if (fact.kind !== 'node') continue;
      if (foreign && fact.change !== 'removed')
        this.foreignArrivals.add(fact.nodeId);
      else this.foreignArrivals.delete(fact.nodeId);
    }
  }

  /** The bound graph changed: whatever was staged belongs to another view. */
  reset(): void {
    this.foreignArrivals.clear();
    const landings = [...this.landings];
    this.landings.length = 0;
    this.memberOf.clear();
    const hadStaging = landings.length > 0 || this.departures.size > 0;
    this.departures.clear();
    if (hadStaging) this.stagingChanged(landings.length > 0);
    for (const landing of landings) this.finish(landing, 'superseded');
  }

  dispose(): void {
    this.reset();
    this.progressListeners.clear();
    this.stagingListeners.clear();
    this.revealListeners.clear();
    this.departListeners.clear();
    this.departureEndListeners.clear();
  }

  beginDeparture(options: BeginDepartureOptions): DepartureHandle {
    const graph = this.host.getGraph();
    if (graph === null || options.pageId !== this.host.getActivePageId())
      return INERT_DEPARTURE;
    const departure: Departure = { roots: new Set(), members: new Set() };
    for (const id of options.rootIds) {
      if (graph.getNode(id) === undefined) continue;
      departure.roots.add(id);
      collectSubtree(graph, id, departure.members);
    }
    if (departure.roots.size === 0) return INERT_DEPARTURE;
    this.departures.add(departure);
    this.showAsIs([...departure.roots]);
    for (const listener of [...this.departListeners]) listener();
    return {
      end: () => {
        if (!this.departures.delete(departure)) return;
        const current = this.host.getGraph();
        if (current === null) return;
        const survivors: string[] = [];
        for (const id of departure.members)
          if (current.getNode(id) !== undefined && !this.isStaged(id))
            survivors.push(id);
        if (survivors.length === 0) return;
        this.showAsIs(survivors);
        this.host.markNodesDirty(survivors);
        for (const listener of [...this.departureEndListeners])
          listener(survivors);
      },
    };
  }

  /**
   * A node put under a departing subtree while it departs is off the canvas
   * with it: it joins that departure, with whatever it brings. Bounded by the
   * frame's changed ids and their ancestry.
   */
  private joinDepartures(graph: StagingGraph, ids: ReadonlySet<string>): void {
    let joined = false;
    const join = (departure: Departure, root: string) => {
      const subtree = new Set<string>();
      collectSubtree(graph, root, subtree);
      for (const id of subtree) {
        if (departure.members.has(id)) continue;
        departure.members.add(id);
        joined = true;
      }
    };
    if (ids.has(ALL_SENTINEL)) {
      for (const departure of this.departures)
        for (const root of departure.roots) join(departure, root);
    } else {
      // Departures can overlap. A joining subtree stays off the canvas until
      // every departure that owns its new ancestry has ended.
      for (const departure of this.departures) {
        for (const id of ids) {
          if (departure.members.has(id)) continue;
          const seen = new Set<string>();
          for (
            let current = graph.getNode(id)?.parentId ?? null;
            current !== null && !seen.has(current);
            current = graph.getNode(current)?.parentId ?? null
          ) {
            seen.add(current);
            if (!departure.members.has(current)) continue;
            join(departure, id);
            break;
          }
        }
      }
    }
    if (!joined) return;
    this.stagingChanged(false, ids.has(ALL_SENTINEL) ? undefined : ids);
    for (const listener of [...this.departListeners]) listener();
  }

  /** Encode these nodes again with their current staging visibility. */
  private showAsIs(ids: readonly string[]): void {
    for (const id of ids) this.owed.push(id);
    this.stagingChanged(false, ids);
    this.host.requestFrame();
  }

  private stagingChanged(arrival: boolean, roots?: Iterable<string>): void {
    if (arrival) this._arrivalRevision += 1;
    this._revision += 1;
    for (const listener of [...this.stagingListeners])
      safeCall(listener, roots);
  }

  beginLanding(options: BeginLandingOptions): LandingHandle {
    const active = this.host.getActivePageId();
    const landing = this.createLanding(
      'explicit',
      options.label,
      options.pageId,
    );
    landing.held = options.holdReveal === true;
    const inert = active === null || options.pageId !== active;
    if (inert) {
      // No canvas shows that page: nothing to stage.
      landing.ended = true;
      this.finish(landing, 'revealed');
    } else {
      this.landings.push(landing);
      this.notify(landing);
    }
    return {
      id: landing.id,
      inert,
      settled: landing.settled,
      claim: (rootIds) => {
        if (this.isFinished(landing) || landing.ended) return;
        for (const id of rootIds) landing.claimed.add(id);
      },
      end: () => {
        if (landing.ended || landing.closing || this.isFinished(landing))
          return;
        // What was written before `end()` is still the scope's, also when
        // the canvas first sees it on the next frame: it closes there.
        landing.closing = true;
        this.host.requestFrame();
      },
      cancel: () => {
        if (this.isFinished(landing)) return;
        landing.ended = true;
        if (landing.roots.size === 0) {
          this.drop(landing, 'cancelled');
          return;
        }
        landing.cancelRequested = true;
        this.host.requestFrame();
      },
      ready: landing.ready,
      release: () => {
        if (!landing.held) return;
        landing.held = false;
        this.host.requestFrame();
      },
      onProgress: (listener) => {
        landing.listeners.add(listener);
        return () => landing.listeners.delete(listener);
      },
    };
  }

  private sliceBudget(): number {
    if (this.fixedSliceNodes !== null) return this.fixedSliceNodes;
    const ms = this.host.isGestureActive()
      ? LANDING_GESTURE_BUDGET_MS
      : LANDING_BUDGET_MS;
    return Math.max(
      MIN_SLICE_NODES,
      Math.min(MAX_SLICE_NODES, Math.floor(ms / this.msPerNode)),
    );
  }

  private readyToReveal(landing: Landing, includeInFlight = true): boolean {
    landing.awaitingRelease = false;
    if (landing.roots.size === 0) return false;
    if (!landing.ended || landing.geometryFrame === null) return false;
    if (this.frame <= landing.geometryFrame) return false;
    if (
      landing.pending.length > 0 ||
      !this.emittedAll(landing, includeInFlight)
    )
      return false;
    if (this.preparers.size > 0 && !landing.prepared) return false;
    if (!this.host.isGeometrySettled(landing.members)) {
      landing.waitFrames += 1;
      if (landing.waitFrames < LANDING_MAX_GEOMETRY_WAIT_FRAMES) return false;
    }
    if (landing.held) {
      landing.awaitingRelease = true;
      landing.resolveReady(true);
      return false;
    }
    return true;
  }

  /** Every root on the wire; the emission walk covers what is under them. */
  private emittedAll(landing: Landing, includeInFlight: boolean): boolean {
    const onWire = (id: string): boolean =>
      (includeInFlight && this.inFlight.has(id)) || this.host.isEmitted(id);
    for (const root of landing.roots) if (!onWire(root)) return false;
    return landing.pending.every(
      (id) => this.memberOf.get(id) !== landing || onWire(id),
    );
  }

  /** Apply this frame's changes to the staged set. True when `dirty` changed. */
  private maintain(
    graph: StagingGraph,
    dirty: MutableDirty,
    removedLandingNodes: Set<string>,
  ): boolean {
    const escalate = new Set<Landing>();
    for (const id of dirty.nodes) {
      if (id === ALL_SENTINEL) continue;
      const landing = this.memberOf.get(id);
      const node = graph.getNode(id);
      if (landing !== undefined) {
        if (node === undefined) {
          landing.changedFrame = this.frame;
          landing.geometryStarted = false;
          this.host.getGeometry?.()?.restart(landing.id);
          this.memberOf.delete(id);
          landing.members.delete(id);
          landing.roots.delete(id);
          removedLandingNodes.add(id);
          continue;
        }
        const parentId = node.parentId;
        const parentLanding =
          parentId === null ? undefined : this.memberOf.get(parentId);
        if (landing.roots.has(id)) {
          // A root moved under something not shown: show both now.
          if (
            parentId !== null &&
            (parentLanding !== undefined || !this.host.isEmitted(parentId))
          ) {
            escalate.add(landing);
            if (parentLanding) escalate.add(parentLanding);
          }
          continue;
        }
        // Moved out from under its landing: show it now.
        if (parentLanding !== landing) {
          escalate.add(landing);
          if (parentLanding) escalate.add(parentLanding);
        } else if (
          parentId !== null &&
          this.host.isEmitted(id) &&
          !this.host.isEmitted(parentId) &&
          !this.owePlacement(graph, landing, parentId)
        ) {
          escalate.add(landing);
        }
        continue;
      }
      if (node === undefined) continue;
      // Something shown now draws from a staged set: show the set with it.
      const instance = node.components.instance;
      if (instance) {
        const source =
          this.memberOf.get(instance.componentSetId) ??
          this.memberOf.get(instance.variantId);
        const own =
          node.parentId === null ? undefined : this.memberOf.get(node.parentId);
        if (source !== undefined && own !== source) escalate.add(source);
      }
      if (node.parentId === null) continue;
      const parentLanding = this.memberOf.get(node.parentId);
      if (parentLanding === undefined) continue;
      // A node already shown moved in: the landing completes now.
      if (this.host.isEmitted(id)) escalate.add(parentLanding);
      else this.adopt(graph, parentLanding, id);
    }
    let changed = removedLandingNodes.size > 0;
    for (const landing of [...this.landings]) {
      if (landing.roots.size > 0 || !landing.ended) continue;
      // Every root removed (an undo, a peer's delete): nothing left to show,
      // but members moved out from under it first (escalated above) survive
      // the removal and are shown now, with whatever they hold.
      if (escalate.delete(landing)) {
        this.release(new Set([landing]), dirty, 'cancelled');
        changed = true;
      } else this.drop(landing, 'cancelled');
    }
    const live = new Set(
      [...escalate].filter((landing) => this.landings.includes(landing)),
    );
    if (live.size > 0) {
      this.release(live, dirty, 'revealed');
      changed = true;
    }
    return changed;
  }

  /**
   * A member on the wire moved under a member that is not: the push carrying
   * the move must place that parent, and every ancestor of it not on the wire
   * yet, under the landing's hidden root first, or the move references a
   * parent the mirror never received. False when the chain does not reach the
   * wire inside the landing (the caller shows the landing instead).
   */
  private owePlacement(
    graph: StagingGraph,
    landing: Landing,
    parentId: string,
  ): boolean {
    const chain: string[] = [];
    let cursor: string | null = parentId;
    while (cursor !== null && !this.host.isEmitted(cursor)) {
      const node = graph.getNode(cursor);
      if (
        node === undefined ||
        this.memberOf.get(cursor) !== landing ||
        chain.includes(cursor)
      )
        return false;
      chain.push(cursor);
      cursor = node.parentId;
    }
    landing.urgent.push(...chain.reverse());
    return true;
  }

  /** New nodes under a staged one join its landing. */
  private adopt(graph: StagingGraph, landing: Landing, id: string): void {
    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (this.memberOf.has(current)) continue;
      this.memberOf.set(current, landing);
      landing.members.add(current);
      for (const child of graph.getChildIds(current)) stack.push(child);
    }
    landing.pending.push(id);
  }

  /**
   * Admit this frame's new arrivals: the roots an open scope's writer claimed,
   * and large arrivals of anyone else. True when a landing grew.
   */
  private detect(
    graph: StagingGraph,
    dirty: MutableDirty,
    admission: ArrivalAdmission,
  ): boolean {
    const scope = this.openScope();
    const claims = scope !== null && scope.claimed.size > 0;
    if (admission === 'claimed' && !claims) return false;
    // Instances weigh more than a node: the fewest nodes that can reach it.
    const fewest = claims
      ? 1
      : this.foreignArrivals.size > 0
        ? Math.ceil(this.flexThreshold / INSTANCE_WEIGHT)
        : this.threshold;
    if (dirty.nodes.size < fewest) return false;
    if (!this.host.canAdmit()) return false;
    const candidates = new Set<string>();
    for (const id of dirty.nodes) {
      if (
        id === ALL_SENTINEL ||
        this.memberOf.has(id) ||
        this.isDeparting(id) ||
        this.releasedThisFrame.has(id) ||
        dirty.nodeTouches.has(id) ||
        this.host.isEmitted(id)
      )
        continue;
      if (graph.getNode(id) !== undefined) candidates.add(id);
    }
    if (candidates.size < fewest) return false;
    const editing = this.host.getEditingNodeId();
    const claimed: Admission[] = [];
    const others: Admission[] = [];
    for (const id of candidates) {
      const node = graph.getNode(id)!;
      if (node.parentId !== null && candidates.has(node.parentId)) continue;
      if (node.parentId !== null && !this.host.isEmitted(node.parentId))
        continue;
      if (node.parentId !== null && replacesDrawnContent(dirty, node.parentId))
        continue;
      const members = stageableSubtree(
        graph,
        node,
        editing,
        (member) => this.host.isEmitted(member),
        this.foreignArrivals.has(id),
      );
      if (members === null) continue;
      const sets = members.filter((member) =>
        hasComponent(graph.getNode(member)!, 'componentSet'),
      );
      if (sets.length > 0 && !this.host.getComponentConsumers) continue;
      (scope?.claimed.has(id) ? claimed : others).push({
        root: id,
        members,
        sets,
      });
    }
    let grew = scope !== null && this.stage(scope, claimed, scope);
    if (admission === 'claimed') return grew;
    const detected = this.withShownConsumersOut(others, null);
    let total = 0;
    let inFlex = 0;
    for (const { root, members } of detected) {
      const parentId = graph.getNode(root)?.parentId;
      const flex =
        this.foreignArrivals.has(root) &&
        parentId != null &&
        graph.getNode(parentId)?.components.children?.flexLayout !== undefined;
      for (const member of members) {
        const weight = graph.getNode(member)?.components.instance
          ? INSTANCE_WEIGHT
          : 1;
        total += 1;
        if (flex) inFlex += weight;
      }
    }
    if (
      detected.length > 0 &&
      (total >= this.threshold || inFlex >= this.flexThreshold)
    ) {
      const landing = this.createLanding(
        'detected',
        undefined,
        this.host.getActivePageId(),
      );
      landing.ended = true;
      landing.phase = 'processing';
      this.landings.push(landing);
      grew = this.stage(landing, detected, null) || grew;
    }
    return grew;
  }

  /** Stage admitted roots in a landing. True when it grew. */
  private stage(
    landing: Landing,
    admissions: Admission[],
    scope: Landing | null,
  ): boolean {
    const admitted = this.withShownConsumersOut(admissions, scope);
    if (admitted.length === 0) return false;
    // Emission pops roots last-in first: sets go out before their instances.
    admitted.sort(
      (a, b) => (a.sets.length > 0 ? 1 : 0) - (b.sets.length > 0 ? 1 : 0),
    );
    landing.admitted = true;
    landing.admittedFrame = this.frame;
    landing.changedFrame = this.frame;
    for (const { root, members } of admitted) {
      landing.roots.add(root);
      landing.pending.push(root);
      for (const member of members) {
        this.memberOf.set(member, landing);
        landing.members.add(member);
      }
    }
    this.stagingChanged(
      true,
      admitted.map(({ root }) => root),
    );
    this.notify(landing);
    this.host.requestFrame();
    return true;
  }

  /**
   * A staged component set must not be drawn from by anything shown: every
   * instance consuming it has to be staged and revealed with it. Drop each
   * root holding a set some other node consumes, until none does (dropping
   * one can leave another root's set consumed by a node now shown).
   */
  private withShownConsumersOut<
    T extends { members: string[]; sets: string[] },
  >(admitted: T[], scope: Landing | null): T[] {
    if (!admitted.some(({ sets }) => sets.length > 0)) return admitted;
    let kept = admitted;
    for (;;) {
      const staged = new Set<string>(scope?.members ?? []);
      for (const { members } of kept) for (const id of members) staged.add(id);
      const next = kept.filter(({ sets }) => {
        if (sets.length === 0) return true;
        for (const consumer of this.host.getComponentConsumers!(sets))
          if (!staged.has(consumer)) return false;
        return true;
      });
      if (next.length === kept.length) return kept;
      kept = next;
    }
  }

  /**
   * Keep staged nodes from the systems until their landing's geometry turn,
   * and afterwards the echo of the geometry the landing published itself. A
   * member changed while its geometry is prepared starts that over; one
   * changed after hands the landing to the ordinary path, which lays out
   * that change as it does any edit.
   */
  private divert(
    dirty: MutableDirty,
    geometry: StagedGeometryPort | null,
  ): ReadonlySet<string> {
    let diverted: Set<string> | null = null;
    const restarted = new Set<Landing>();
    for (const id of dirty.nodes) {
      const landing = this.memberOf.get(id);
      if (landing === undefined) continue;
      // A text re-measure marks a node it did not change: never an echo.
      const echo =
        !dirty.fontOnlyNodes?.has(id) && geometry?.isOwnEcho(id) === true;
      if (landing.geometryFrame !== null && !echo) {
        landing.injected = true;
        continue;
      }
      if (!echo) {
        landing.changedFrame = this.frame;
        if (geometry !== null && landing.geometryStarted)
          restarted.add(landing);
      }
      dirty.nodes.delete(id);
      dirty.nodeTouches.delete(id);
      dirty.siblingOrderOnlyNodes?.delete(id);
      dirty.transformPositionOnly?.delete(id);
      dirty.fontOnlyNodes?.delete(id);
      (diverted ??= new Set()).add(id);
    }
    for (const landing of restarted) this.restartGeometry(landing, geometry!);
    return diverted ?? EMPTY_IDS;
  }

  private restartGeometry(
    landing: Landing,
    geometry: StagedGeometryPort,
  ): void {
    // A landing edited on every frame never settles: past the limit the
    // ordinary path takes it (see `admit`).
    landing.geometryRestarts += 1;
    landing.geometryStarted = false;
    geometry.restart(landing.id);
  }

  /** Hand a landing's members to the systems as full updates, once. */
  private inject(
    graph: StagingGraph,
    landing: Landing,
    dirty: MutableDirty,
  ): void {
    landing.geometryFrame = this.frame;
    landing.injected = true;
    for (const id of subtreeOrder(graph, landing.roots, landing)) {
      dirty.nodes.add(id);
      dirty.nodeTouches.delete(id);
      dirty.siblingOrderOnlyNodes?.delete(id);
      dirty.transformPositionOnly?.delete(id);
    }
    this.host.requestFrame();
  }

  /**
   * Show landings now, whatever their state, on the ordinary path: unstaged,
   * every member handed to the systems and the serializer as a full update,
   * parents first. Costs one ordinary insert; for escalations and cancels.
   */
  private release(
    landings: ReadonlySet<Landing>,
    dirty: MutableDirty | null,
    outcome: LandingOutcome,
  ): void {
    const graph = this.host.getGraph();
    const members = new Set<string>();
    for (const landing of landings)
      for (const id of landing.members) members.add(id);
    const ids: string[] = [];
    if (graph !== null) {
      const tops = [...members].filter((id) => {
        const parentId = graph.getNode(id)?.parentId ?? null;
        return parentId === null || !members.has(parentId);
      });
      const stack = tops.reverse();
      const seen = new Set<string>();
      while (stack.length > 0) {
        const id = stack.pop()!;
        if (!members.has(id) || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
        const children = graph.getChildIds(id);
        for (let i = children.length - 1; i >= 0; i -= 1)
          stack.push(children[i]!);
      }
    }
    const roots: string[] = [];
    for (const landing of landings) {
      roots.push(...landing.roots);
      this.unstage(landing);
    }
    if (dirty !== null) {
      for (const id of ids) {
        this.releasedThisFrame.add(id);
        dirty.nodes.delete(id);
        dirty.nodes.add(id);
        dirty.nodeTouches.delete(id);
        dirty.siblingOrderOnlyNodes?.delete(id);
        dirty.transformPositionOnly?.delete(id);
      }
    } else {
      this.owed.push(...ids);
      this.host.markNodesDirty(ids);
      for (const listener of [...this.revealListeners]) listener(roots);
    }
    for (const landing of landings) {
      landing.phase = 'revealing';
      this.notify(landing);
      this.finish(landing, outcome);
    }
    this.host.requestFrame();
  }

  private unstage(landing: Landing): void {
    for (const id of landing.members)
      if (this.memberOf.get(id) === landing) this.memberOf.delete(id);
    const index = this.landings.indexOf(landing);
    if (index >= 0) this.landings.splice(index, 1);
    // A scope whose nodes all took the ordinary path kept nothing off the canvas.
    if (landing.admitted) this.stagingChanged(true, landing.roots);
  }

  private drop(landing: Landing, outcome: LandingOutcome): void {
    this.unstage(landing);
    this.finish(landing, outcome);
  }

  /** Scopes `end()`ed since the last frame close once it was admitted. */
  private closeEndedScopes(): void {
    for (const landing of [...this.landings]) {
      if (!landing.closing) continue;
      landing.closing = false;
      landing.ended = true;
      if (landing.roots.size === 0) {
        this.drop(landing, 'revealed');
        continue;
      }
      landing.phase = 'processing';
      this.notify(landing);
      this.host.requestFrame();
    }
  }

  private openScope(): Landing | null {
    const page = this.host.getActivePageId();
    for (let i = this.landings.length - 1; i >= 0; i -= 1) {
      const landing = this.landings[i]!;
      if (
        landing.source === 'explicit' &&
        !landing.ended &&
        landing.pageId === page
      )
        return landing;
    }
    return null;
  }

  private createLanding(
    source: LandingSource,
    label: string | undefined,
    pageId: string | null,
  ): Landing {
    let resolve!: (outcome: LandingOutcome) => void;
    const settled = new Promise<LandingOutcome>((r) => (resolve = r));
    let resolveReady!: (ready: boolean) => void;
    const ready = new Promise<boolean>((r) => (resolveReady = r));
    return {
      held: false,
      awaitingRelease: false,
      resolveReady,
      ready,
      id: this.nextId++,
      source,
      ...(label !== undefined ? { label } : {}),
      pageId,
      roots: new Set(),
      members: new Set(),
      claimed: new Set(),
      pending: [],
      urgent: [],
      sentPrepared: new Set(),
      ended: false,
      closing: false,
      cancelRequested: false,
      outcome: 'revealed',
      admitted: false,
      admittedFrame: this.frame,
      geometryFrame: null,
      injected: false,
      changedFrame: this.frame,
      geometryStarted: false,
      geometryRestarts: 0,
      prepared: false,
      waitFrames: 0,
      done: 0,
      phase: source === 'explicit' ? 'receiving' : 'processing',
      listeners: new Set(),
      resolve,
      settled,
    };
  }

  private isFinished(landing: Landing): boolean {
    return (
      landing.phase === 'revealed' ||
      landing.phase === 'cancelled' ||
      landing.phase === 'superseded'
    );
  }

  private finish(landing: Landing, outcome: LandingOutcome): void {
    if (this.isFinished(landing)) return;
    this.host.getGeometry?.()?.release(landing.id);
    for (const preparer of this.preparers) preparer.release(landing.id);
    landing.phase = outcome;
    landing.held = false;
    landing.resolveReady(false);
    this.notify(landing);
    landing.listeners.clear();
    landing.resolve(outcome);
  }

  private progress(landing: Landing): LandingProgress {
    return {
      id: landing.id,
      source: landing.source,
      ...(landing.label !== undefined ? { label: landing.label } : {}),
      phase: landing.phase,
      nodes: landing.members.size,
      done: Math.min(landing.done, landing.members.size),
    };
  }

  private notify(landing: Landing): void {
    if (landing.listeners.size === 0 && this.progressListeners.size === 0)
      return;
    const progress = this.progress(landing);
    for (const listener of [...landing.listeners]) safeCall(listener, progress);
    for (const listener of [...this.progressListeners])
      safeCall(listener, progress);
  }
}

function isCompletable(landing: Landing): boolean {
  return (landing.ended || landing.closing) && !landing.held;
}

function safeCall<T>(listener: (value: T) => void, value: T): void {
  try {
    listener(value);
  } catch (error) {
    console.error('[ArrivalStaging] listener threw', error);
  }
}

/**
 * Whether this frame's change to a shown parent may replace what it draws
 * (a detached instance's resolved tree): its new children must show with it.
 */
function replacesDrawnContent(dirty: MutableDirty, parentId: string): boolean {
  if (!dirty.nodes.has(parentId)) return false;
  const touched = dirty.nodeTouches.get(parentId);
  return touched === undefined || touched.has('instance');
}

/** The landing's members under its roots, parents first. */
function subtreeOrder(
  graph: StagingGraph,
  roots: Iterable<string>,
  landing: Landing,
): string[] {
  const out: string[] = [];
  const stack = [...roots].reverse();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (!landing.members.has(id)) continue;
    out.push(id);
    const children = graph.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  return out;
}

/**
 * The subtree under a new arrival root, parents first, or `null` when Phase 1
 * cannot stage it: its parent's geometry depends on it in a way the reveal
 * cannot settle alone (a Flex flow child, unless `flexAllocationKnown` admits
 * one whose allocation is known ahead; an auto-fitting parent), it sits in a component set, it holds the node being
 * text-edited, or a node already on the canvas moved into it. A component set
 * it holds is new with it; who draws from it is the caller's check.
 */
export function stageableSubtree(
  graph: StagingGraph,
  root: BaseNode,
  editingNodeId: string | null,
  isShown: (id: string) => boolean = () => false,
  /** A peer's or an agent's arrival: a known Flex allocation may stage. */
  flexAllocationKnown = false,
): string[] | null {
  if (root.parentId !== null) {
    const parent = graph.getNode(root.parentId);
    if (parent === undefined) return null;
    // Not `flexFlowParent`: a hidden root can be shown before its reveal.
    if (
      parent.components.children?.flexLayout &&
      root.components.layoutChild?.participation !== 'absolute' &&
      !(flexAllocationKnown && flexAllocationIsKnown(parent, root))
    )
      return null;
    if (isAutoFittingContainer(parent)) return null;
    let ancestor: BaseNode | undefined = parent;
    const seen = new Set<string>();
    while (ancestor !== undefined && !seen.has(ancestor.id)) {
      seen.add(ancestor.id);
      if (hasComponent(ancestor, 'componentSet')) return null;
      ancestor =
        ancestor.parentId === null
          ? undefined
          : graph.getNode(ancestor.parentId);
    }
  }
  const members: string[] = [];
  const stack = [root.id];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = graph.getNode(id);
    if (node === undefined) continue;
    if (id === editingNodeId || isShown(id)) return null;
    members.push(id);
    const children = graph.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!);
  }
  return members;
}

/** Add `rootId` and every node under it to `into`. */
function collectSubtree(
  graph: StagingGraph,
  rootId: string,
  into: Set<string>,
): void {
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (into.has(id)) continue;
    into.add(id);
    for (const child of graph.getChildIds(id)) stack.push(child);
  }
}
