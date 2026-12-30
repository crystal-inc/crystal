import { flexFlowParent } from '../../../systems/sceneGeometry/flexFlow';
import { canvasLayoutChildren } from '../../../core/arrivalStaging/canvasLayoutChildren';
import { isLiveDestination } from '../../../core/arrivalStaging/isLiveDestination';
import { createAuthoredLocalScenePublisher } from '../../../core/AuthoredLocalScenePublisher';
import { generateId } from '@repo/shared';
/**
 * One canvas drag, from press to its single labeled commit. Option toggles
 * Move/Duplicate per sample against the same frozen press anchor; nothing
 * writes the document until the one-shot terminal.
 */
import {
  IDENTITY_AFFINE,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import {
  indexAfter,
  indexBetween,
  filterToTopLevel,
  orderedSiblingNodes,
  readNodePlacement,
  nodeSceneTargets,
  sceneTargetKey,
  type OverlayOwner,
  type OwnedLocalScene,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  canReparentNode,
  canAcceptChildInGraph,
  hasComponent,
  normalizeTransformForWrite,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  absorbAfterPlacing,
  applyPreparedSiblingReparent,
  fixFillOutsideAutoLayout,
  prepareDuplicateForest,
  prepareSiblingAbsorptions,
  pruneEmptyAncestors,
  type DuplicateForestFailure,
  type DuplicateForestPlacement,
  type DuplicateRootPlacement,
  type PreparedDuplicateForest,
  type PreparedSiblingReparent,
} from '@repo/engine/operations';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  resolveFlexLayout,
} from '@repo/engine/layout';
import {
  reconcileSnapGuides,
  type SnapLine,
  type SnapWriteError,
} from '@repo/engine/snapping';
import type { SnapGuideStore } from '../../../render-core/chrome/SnapGuideStore';
import {
  createCacheScope,
  measureDevWork,
  type CanvasModifiers,
} from '@repo/shared';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import { buildDragPreview } from './DragPreview';
import {
  projectAutoLayoutDeparture,
  type AutoLayoutDepartureProjection,
} from './AutoLayoutDeparture';
import {
  createDragLift,
  readDragAncestorBasis,
  type DragAncestorBasis,
  type DragLift,
} from './DragLift';
import {
  fitsAutoLayoutDrop,
  fitsOrdinaryFrameDrop,
  isNestedOrdinaryFrame,
} from './DragTargetFit';
import { DragAutoFitPreview } from './DragAutoFitPreview';
import { PreparedDragTranslation } from './PreparedDragTranslation';
import { DUPLICATE_CURSOR } from '../../cursors';
import { NodeLiveEditSession } from '../../NodeLiveEditSession';
import { DragTracker } from '../../helpers/DragTracker';
import { type ParentPlacement } from '../../helpers/parentPlacement';
import { createParentPlacementFrame } from '../../helpers/parentPlacementFrame';
import type { InteractionCancelReason } from '../../InteractionLayer';
import type { NodeDragOrigin } from './NodeDragOrigin';
import { DwellTimer } from '../../helpers/DwellTimer';
import { DropHighlight } from './DropHighlight';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper, type DragSnapSession } from './DragSnapHelper';
import {
  autoLayoutInsertionInput,
  autoLayoutWorldAffine,
  canInsertAutoLayoutChild,
  carriedAutoLayoutInsertion,
  chooseAutoLayoutInsertion,
  findCanvasInsertionTarget,
  prepareAutoLayoutInsertion,
  prepareAutoLayoutReorderSlot,
  publishAutoLayoutInsertion,
  watchAutoLayoutInsertion,
  type AutoLayoutInsertionLayout,
  type AutoLayoutInsertionPreview,
} from '../../../render-core/chrome/AutoLayoutInsertionPreview';
import {
  buildDragPlacementPlan,
  type DragMode,
  type DragPlacementPlan,
  type DragReorderPlacement,
} from './DragPlacementPlan';
import { FRAME_ENTER_DELAY } from '../../../config';
import { DragOutsideParentProtection } from './DragOutsideParentProtection';
import {
  createEffectiveTransformFrame,
  resolveEffectiveWorldAffine,
} from '../../../core/effectiveTransform';

/** Why a drag ended without landing anything: the input layer's vocabulary. */
export type DragCancelCause = InteractionCancelReason;

/**
 * Why a drag that reached its terminal wrote nothing: a forest failure, a
 * document/page swap mid-gesture, or a destination `canAcceptChild` refused.
 */
export type DragFailureReason =
  | DuplicateForestFailure['kind']
  | 'graph-changed'
  | 'page-changed'
  | 'illegal-destination';

/**
 * What a release meant. Nothing moves below the drag threshold, so only a
 * `click` still owes the selection a click's answer; see {@link releasedAsClick}.
 */
export type NodeDragOutcome =
  | { readonly kind: 'click' }
  | { readonly kind: 'no-change' }
  | {
      readonly kind: 'committed';
      readonly operation: DragMode;
      readonly rootIds: readonly string[];
    }
  | { readonly kind: 'cancelled'; readonly reason: DragCancelCause }
  | { readonly kind: 'failed'; readonly reason: DragFailureReason };

/** Whether this release still owes the selection what a plain click would pick. */
export function releasedAsClick(outcome: NodeDragOutcome): boolean {
  return outcome.kind === 'click';
}

/**
 * One complete reading of the gesture's inputs (position AND held keys), so a
 * modifier change is just another sample at the same position.
 */
export interface DragSample {
  readonly pointerWorld: Point;
  /** What the held keys MEAN; see `normalizeCanvasModifiers`. */
  readonly modifiers: CanvasModifiers;
}

/**
 * What one sample's snap shows: its alignment guides, and the session that
 * measured them, which also measures equal gaps. No session: snapping is off
 * for this sample, so nothing is shown.
 */
interface DragGuides {
  readonly guides: SnapLine[];
  readonly session?: DragSnapSession;
}

/**
 * What the gesture is carrying this frame: committed ids, or the result roots
 * of a still-projected duplicate forest. Downstream reads only `rootIds`.
 */
export type DragSubject =
  | { readonly mode: 'Move'; readonly rootIds: readonly string[] }
  | {
      readonly mode: 'Duplicate';
      readonly forest: PreparedDuplicateForest;
      readonly rootIds: readonly string[];
    };

export interface CanvasNodeDragSession {
  /** The press has crossed the movement threshold; arming alone is not a drag. */
  readonly isDragging: boolean;
  /** Feed one complete reading of the gesture's inputs. */
  sample(sample: DragSample): void;
  /**
   * Land the last {@link sample}. One-shot: the plan is frozen synchronously
   * and every later call returns this same promise.
   */
  finish(): Promise<NodeDragOutcome>;
  /** End the gesture by ABANDONING it: no graph write, everything released. */
  cancel(cause: DragCancelCause): void;
}

/** Nothing is placed while the forest is only being previewed. */
const NO_PLACEMENT: DuplicateForestPlacement = new Map();

/** A Duplicate disqualifies no snap target; see the snap block in `applySample`. */
const NO_SNAP_EXCLUSIONS: readonly string[] = [];

/** Target sibling order inside an auto-layout parent, replayed on commit. */
interface ReorderIntent {
  parentId: string;
  order: readonly string[];
}

/**
 * The copies, prepared ONCE per gesture so an Option toggle keeps the same ids.
 * Their own overlay owner lets releasing Option drop them without touching the
 * Move claims.
 */
interface DuplicateFrame {
  readonly forest: PreparedDuplicateForest;
  /** Stable owner; `clear` retires a capability, so re-pressing Option takes a fresh one. */
  readonly owner: OverlayOwner;
  overlay: OwnedLocalScene;
  /** Source root id → the id of its copy, for the roots the forest kept. */
  readonly resultBySource: ReadonlyMap<string, string>;
  readonly sourceByResult: ReadonlyMap<string, string>;
  /** The result roots, in the forest's own order. */
  readonly rootIds: readonly string[];
  readonly selection: readonly SceneTarget[];
  /** The primary's copy, or the first result root if the primary normalized away. */
  readonly primaryResultId: string;
  /**
   * The forest's own parent per result root, read back from the projection: a
   * ComponentSet VARIANT duplicates into an INSTANCE beside the set, not in it.
   */
  readonly defaultParentByResult: Map<string, string | null>;
}

/**
 * The gesture's mutable half. The anchor fields (`nodeStartWorld*`,
 * `cursorStartWorld`) are written once at begin, which is why a mode switch
 * never moves anything.
 */
interface DragActive {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  /** The session's own projection: the Move claims, never the copies. */
  readonly owner: OverlayOwner;
  overlay: OwnedLocalScene;
  /** The SOURCE element the press resolved to. Never swapped. */
  nodeId: string;
  /** The roots the press said this gesture carries, as the handler snapshotted them. */
  sourceRootIds: readonly string[];
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
  /** Target world x/y computed from the last sample. */
  lastTargetX: number;
  lastTargetY: number;
  readonly originalParents: ReadonlyMap<string, string | null>;
  readonly reparentedIds: Set<string>;
  readonly outsideProtection: DragOutsideParentProtection;
  pendingParents: Map<string, string>;
  /** A different Auto Layout displays this slot before any entry is made. */
  pendingAutoLayout: AutoLayoutInsertionPreview | null;
  /** The container deciding the current insertion or live sibling reflow. */
  flowTarget: string | null;
  /** Scene revisions after publishing the last pointer sample, including its own preview writes. */
  targetGraphVersion: number;
  targetOverlayRevision: number;
  targetStagingRevision: number | undefined;
  /** Draw-only ancestry for carried nodes floating at logical page level. */
  readonly liftedRoots: Map<string, DragLift>;
  /**
   * Source root → its place back to front, read when the first roots change
   * parent. Dragging page layers across the page never needs it.
   */
  stackingRank: ReadonlyMap<string, number> | null;
  /** Opacity before lifting carried roots over a different Auto Layout. */
  readonly arrivalOpacity: Map<string, number>;
  /** Last reorder intent recorded inside an auto-layout parent, if any. */
  reorderIntent: ReorderIntent | null;
  /**
   * Parent-local flow positions of the siblings displaced by an auto-layout
   * reorder, published so they open a gap under the cursor. Empty otherwise.
   */
  siblingReflow: Map<string, Point>;
  /** Pointer world position at pointerdown: the axis-lock delta origin. */
  cursorStartWorld: Point;
  /** The last applied sample, replayed when a dwell enters a new parent. */
  lastSample: DragSample | null;
}

/** One carried root as the per-sample parenting pass reads it. */
interface CarriedRoot {
  readonly id: string;
  /** The source root a copy stands for; the id itself in a Move. */
  readonly sourceId: string;
  readonly current: string | null;
}

interface CarriedPlacement {
  readonly rootIds: readonly string[];
  readonly graph: SceneGraphLike;
  readonly graphVersion: number;
  readonly overlayRevision: number;
  /** Every reparentable carried root with a known effective parent. */
  readonly all: CarriedRoot[];
  /** Those of `all` that currently sit inside a parent. */
  readonly parented: CarriedRoot[];
  /** Whether `all` and `parented` already run back to front. */
  stacked: boolean;
  /** Those whose current parent can own their position on drop. */
  readonly flowChildren: readonly CarriedRoot[];
  accepts(
    target: NonNullable<ReturnType<SceneGraphLike['getNode']>>,
    id: string,
  ): boolean;
}

class CanvasNodeDrag implements CanvasNodeDragSession {
  private readonly context: SharedEngineContext;
  private readonly autoFitPreview: DragAutoFitPreview;
  private readonly dropHighlight: DropHighlight;
  private readonly dwell: DwellTimer;
  private readonly multiSelect = new MultiSelectDrag();
  // Owner: one drag. Capacity: one compiled placement frame, bounded by its
  // carried roots. Valid only for the unchanged begin graph and hierarchy;
  // clear on a structural/mode preview and dispose on every terminal exit.
  private readonly translationScope = createCacheScope();
  private readonly translation = this.translationScope.slot<{
    readonly prepared: PreparedDragTranslation | null;
  } | null>(null);
  private readonly placementScope = createCacheScope();
  private readonly placement =
    this.placementScope.slot<CarriedPlacement | null>(null);
  private readonly snap: DragSnapHelper;
  /** Snap targets prepared once per gesture and mode (Duplicate excludes nothing). */
  private readonly terminalScope = createCacheScope();
  private readonly snapSessions = this.terminalScope.map<
    DragMode,
    DragSnapSession
  >();
  // Owner: this gesture. One settled layout and one preview layout for its
  // current parent. The settled input changes with the authored graph or an
  // overlay from another owner, while its order stays free of this drag's claims.
  // The preview also depends on the overlay order and the carried roots.
  private readonly settledAutoLayout = this.terminalScope.slot<{
    graph: SceneGraphLike;
    version: number;
    parentId: string;
    inputs: ReadonlySet<string>;
    stagingRevision: number | undefined;
    chooseSlot: ReturnType<typeof prepareAutoLayoutReorderSlot>;
  } | null>(null);
  private readonly previewAutoLayout = this.terminalScope.slot<{
    graph: SceneGraphLike;
    version: number;
    overlayRevision: number;
    parentId: string;
    carried: readonly string[];
    stagingRevision: number | undefined;
    layout: AutoLayoutInsertionLayout;
    reflow: Map<string, Point>;
  } | null>(null);
  // Owner: this gesture. One live departure geometry, valid until an authored
  // or overlay revision changes. Its spatial candidates and slot share a view.
  private readonly departureProjection = this.terminalScope.slot<{
    graph: SceneGraphLike;
    version: number;
    overlayRevision: number;
    includeFixed: boolean;
    projection: AutoLayoutDepartureProjection | null;
  } | null>(null);
  private readonly departureInsertion = this.terminalScope.slot<{
    projection: AutoLayoutDepartureProjection;
    parentId: string;
    stagingRevision: number | undefined;
    choose: ReturnType<typeof prepareAutoLayoutInsertion>;
  } | null>(null);
  private readonly cursor = new DragTracker();
  /** The document and page this gesture is allowed to land in. */
  private readonly beginGraph: SceneGraphLike;
  private readonly beginGraphVersion: number;
  private readonly beginPageId: string;
  private readonly authoredScenePreviewId = generateId();
  private readonly autoFitOwner = Symbol('drag-auto-fit');
  private readonly authoredScene: ReturnType<
    typeof createAuthoredLocalScenePublisher
  >;
  private active: DragActive | null = null;
  /** The copies, once anything has asked for them. Prepared at most once. */
  private duplicate: DuplicateFrame | null = null;
  /** Whether Duplicate is the mode currently on screen. */
  private duplicateVisible = false;
  /** Raised once a Duplicate has actually landed, so the release keeps it selected. */
  private duplicateCommitted = false;
  /** The selection this session has asserted, so it never asserts it twice. */
  private appliedSelectionKey = '';
  private appliedSelection: readonly SceneTarget[] | null = null;
  private sourceSelection: readonly SceneTarget[] = [];
  /** Raised before the terminal's synchronous work, so re-entrant samples are ignored. */
  private ended = false;
  private released = false;
  private terminal: Promise<NodeDragOutcome> | null = null;

  constructor(context: SharedEngineContext, origin: NodeDragOrigin) {
    this.terminalScope.own(() => this.translationScope.dispose());
    this.terminalScope.own(() => this.placementScope.dispose());
    this.terminalScope.own(() => {
      for (const session of this.snapSessions.values()) session.dispose();
    });
    this.translationScope.own(() =>
      this.translation.current?.prepared?.dispose(),
    );
    this.context = context;
    this.terminalScope.own(
      context.localScene.subscribe(({ owner, affectedIds }) => {
        if (owner === this.active?.owner || owner === this.duplicate?.owner)
          return;
        const projection = this.departureProjection.current?.projection;
        if (
          owner !== this.autoFitOwner &&
          projection &&
          affectedIds.some((id) =>
            projection.readsLayout(
              id,
              context.localScene.getEffectiveParentId(id),
            ),
          )
        ) {
          this.departureProjection.current = null;
        }
        const settled = this.settledAutoLayout.current;
        if (
          settled &&
          affectedIds.some(
            (id) =>
              settled.inputs.has(id) ||
              context.localScene.getEffectiveParentId(id) === settled.parentId,
          )
        ) {
          this.settledAutoLayout.current = null;
        }
      }),
    );
    this.terminalScope.own(
      watchAutoLayoutInsertion(
        context,
        () => this.active?.flowTarget ?? null,
        () => {
          const active = this.active;
          if (
            !this.ended &&
            active?.lastSample &&
            this.dropDecisionIsStale(active)
          )
            this.previewSample(active.lastSample);
        },
      ),
    );
    this.authoredScene = createAuthoredLocalScenePublisher(
      context.presence,
      this.authoredScenePreviewId,
    );
    this.autoFitPreview = new DragAutoFitPreview(
      context,
      this.authoredScene.wrap(context.localScene.forOwner(this.autoFitOwner)),
    );
    this.terminalScope.own(() => this.autoFitPreview.clear());
    this.dropHighlight = new DropHighlight(context);
    this.snap = new DragSnapHelper(context);
    this.beginGraph = context.state.getGraph();
    this.beginGraphVersion = this.beginGraph.getVersion();
    this.beginPageId = context.state.getActivePageId();
    this.dwell = new DwellTimer(FRAME_ENTER_DELAY, (frameId) =>
      this.enterPreviewParent(frameId),
    );

    measureDevWork(
      'drag.begin',
      () => this.beginDrag(origin),
      () => ({ roots: origin.rootIds.length }),
    );
  }

  /** Small diagnostic metadata, constructed only while a DEV recorder is active. */
  private timingDetails() {
    return {
      owner: String(this.active?.owner),
      gestureId: this.context.presence.getLocalPresence()?.gestureId ?? null,
      roots: this.active?.sourceRootIds.length ?? 0,
      duplicate: this.duplicateVisible,
      reflow: this.active?.siblingReflow.size ?? 0,
      zoom: this.context.state.getViewport().scale,
    };
  }

  /** Dwelling enters only the frame still under the pointer. */
  private enterPreviewParent(frameId: string): void {
    const active = this.active;
    const sample = active?.lastSample;
    if (!active || !sample) return;
    if (this.dropDecisionIsStale(active)) {
      this.previewSample(sample);
      // Changing destinations starts a new dwell, rather than entering the old one.
      if (this.dwell.pending !== frameId) return;
      this.dwell.cancel();
    }
    const entered = this.applyPendingParent(active, frameId);
    // Re-apply with the held keys so an Auto Layout parent places the node.
    this.previewSample(sample);
    if (entered) this.dropHighlight.set(frameId);
  }

  /** Apply one ordinary parenting decision. Release does not create another dwell. */
  private applyPendingParent(active: DragActive, frameId: string): boolean {
    const graph = this.currentDeparture(active)?.graph ?? this.effectiveGraph();
    const parent = graph.getNode(frameId);
    const force = active.lastSample?.modifiers.primary === true;
    const fits =
      parent &&
      !this.context.staging?.isStaged(frameId) &&
      (force || this.fitsOrdinaryDragTarget(graph, parent));
    let entered = false;
    this.structureOverlay().batch(() => {
      for (const [id, parentId] of active.pendingParents) {
        const child = graph.getNode(id);
        if (
          parentId === frameId &&
          parent &&
          child &&
          fits &&
          (!parent.components.children?.flexLayout ||
            force ||
            fitsAutoLayoutDrop(child, parent)) &&
          canAcceptChildInGraph(graph, parent, child)
        ) {
          this.setRootPreviewParent(id, parentId);
          entered = true;
        }
      }
    });
    active.pendingParents.clear();
    return entered;
  }

  /**
   * Carried layers enter a new parent one by one, each above the last: from the
   * back, whichever was grabbed and in whatever order they were picked.
   */
  private stackBackToFront(
    active: DragActive,
    placement: CarriedPlacement,
  ): void {
    if (placement.stacked) return;
    placement.stacked = true;
    const graph = this.context.state.getGraph();
    const rank = (active.stackingRank ??= new Map(
      orderedSiblingNodes(
        graph,
        active.sourceRootIds.flatMap((id) => graph.getNode(id) ?? []),
      ).map(({ id }, index) => [id, index]),
    ));
    const byRank = (a: CarriedRoot, b: CarriedRoot) =>
      (rank.get(a.sourceId) ?? 0) - (rank.get(b.sourceId) ?? 0);
    placement.all.sort(byRank);
    placement.parented.sort(byRank);
  }

  /** Put the arrivals in the marked slot only once the pointer is released. */
  private placePendingAutoLayout(
    active: DragActive,
    drop: AutoLayoutInsertionPreview,
  ): boolean {
    const graph = this.currentDeparture(active)?.graph ?? this.effectiveGraph();
    const parent = graph.getNode(drop.parentId);
    if (
      !parent ||
      !canInsertAutoLayoutChild(graph, parent.id, this.context.staging)
    )
      return false;
    const force = active.lastSample?.modifiers.primary === true;
    const locks = this.context.state.getLocks();
    const arrivals: BaseNode[] = [];
    for (const id of active.pendingParents.keys()) {
      const child = graph.getNode(id);
      if (
        !child ||
        !canAcceptChildInGraph(graph, parent, child) ||
        locks.isEscapeLocked(this.sourceIdFor(id), parent.id) ||
        (!force && !fitsAutoLayoutDrop(child, parent))
      )
        return false;
      arrivals.push(child);
    }
    if (arrivals.length === 0) return false;
    const entries = this.context.localScene.getEffectiveChildEntries(parent.id);
    const next = entries[drop.structuralIndex]?.index ?? null;
    let previous = entries[drop.structuralIndex - 1]?.index ?? null;
    this.structureOverlay().batch(() => {
      for (const child of arrivals) {
        if (isCurrentFlexFlowChild(child)) {
          previous = indexBetween(previous, next);
          this.setRootPreviewParent(child.id, parent.id, previous);
        } else {
          this.setRootPreviewParent(child.id, parent.id);
        }
      }
    });
    active.reorderIntent = {
      parentId: parent.id,
      order: this.context.localScene.getEffectiveChildIds(parent.id),
    };
    return true;
  }

  get isDragging(): boolean {
    return this.cursor.hasCrossedThreshold;
  }

  sample(sample: DragSample): void {
    if (this.ended) return;
    if (!this.active) return;

    const info = this.cursor.update(
      sample.pointerWorld,
      this.context.state.getViewport().scale,
    );
    // Below the threshold the press is still a click: nothing moves.
    if (!info?.pastThreshold) return;

    const wanted: DragMode = sample.modifiers.duplicate ? 'Duplicate' : 'Move';
    // A switch applies this sample itself (or aborts the gesture on failure).
    if (this.switchMode(wanted, sample)) return;
    this.previewSample(sample);
  }

  private previewSample(sample: DragSample): void {
    const active = this.active;
    if (!active) return;
    const guides = measureDevWork(
      'drag.sample',
      () => this.applySample(sample),
      () => this.timingDetails(),
    );
    if (!guides) return;
    measureDevWork(
      'drag.publish-preview',
      () => this.publishPreview(guides),
      () => this.timingDetails(),
    );
    active.targetGraphVersion = this.context.state.getGraph().getVersion();
    active.targetOverlayRevision = this.context.localScene.getRevision();
    active.targetStagingRevision = this.context.staging?.revision;
  }

  private dropDecisionIsStale(active: DragActive): boolean {
    const state = this.context.state;
    const graph = state.getGraph();
    return (
      graph === this.beginGraph &&
      state.getActivePageId() === this.beginPageId &&
      (active.targetGraphVersion !== graph.getVersion() ||
        active.targetOverlayRevision !==
          this.context.localScene.getRevision() ||
        active.targetStagingRevision !== this.context.staging?.revision)
    );
  }

  finish(): Promise<NodeDragOutcome> {
    if (this.terminal !== null) return this.terminal;
    // Set before `settle`, which freezes its plan before its first `await`.
    this.ended = true;
    this.terminal = this.settle();
    return this.terminal;
  }

  cancel(cause: DragCancelCause): void {
    if (this.ended) return;
    this.ended = true;
    this.terminal = Promise.resolve<NodeDragOutcome>({
      kind: 'cancelled',
      reason: cause,
    });
    this.dwell.cancel();
    measureDevWork(
      'drag.release',
      () => this.release(),
      () => this.timingDetails(),
    );
  }

  /** End a gesture that can no longer be honoured; writes nothing, restores selection. */
  private abort(reason: DragFailureReason): void {
    if (this.ended) return;
    this.ended = true;
    this.terminal = Promise.resolve<NodeDragOutcome>({
      kind: 'failed',
      reason,
    });
    this.dwell.cancel();
    measureDevWork(
      'drag.release',
      () => this.release(),
      () => this.timingDetails(),
    );
  }

  /** The terminal act; everything it reads is captured before the first `await`. */
  private async settle(): Promise<NodeDragOutcome> {
    try {
      const active = this.active;
      if (!active) {
        // Nothing was ever carried (press on a node not in the scene).
        measureDevWork(
          'drag.release',
          () => this.release(),
          () => this.timingDetails(),
        );
        return { kind: 'click' };
      }

      const state = this.context.state;
      // Sampling cannot move anything before the drag threshold. Settlement
      // must use the same rule: layout/projection changes during a plain press
      // are not user movement and must never become a Move or reset a click pair.
      if (!this.cursor.hasCrossedThreshold) {
        state.tryReleaseLock(active.nodeId);
        return { kind: 'click' };
      }
      this.snap.clearGuides();

      // The gesture may have outlived its hit or slot. Resolve the last pointer
      // sample before consuming either decision against the new scene.
      const sample = active.lastSample;
      if (sample && this.dropDecisionIsStale(active)) {
        // Preserve the atomic refusal when an already accepted destination
        // becomes illegal. A valid frame whose geometry changed can be retargeted.
        const effectiveGraph = this.effectiveGraph();
        const previousTargets = new Map<string, string | null>();
        for (const id of active.reparentedIds) {
          const node = effectiveGraph.getNode(id);
          if (node) {
            previousTargets.set(
              id,
              active.liftedRoots.has(id) ? null : node.parentId,
            );
          }
        }
        if (active.pendingAutoLayout)
          for (const [id, parentId] of active.pendingParents)
            previousTargets.set(id, parentId);
        const autoLayout = active.pendingAutoLayout;
        const invariant =
          autoLayout &&
          !canInsertAutoLayoutChild(
            effectiveGraph,
            autoLayout.parentId,
            this.context.staging,
          )
            ? 'illegal-destination'
            : this.preflight(previousTargets, effectiveGraph);
        if (invariant !== null) {
          state.tryReleaseLock(active.nodeId);
          return { kind: 'failed', reason: invariant };
        }
        this.applySample(sample);
      }
      const flushedFrame = this.dwell.flush();
      if (flushedFrame !== null) this.applyPendingParent(active, flushedFrame);
      if (
        active.pendingAutoLayout &&
        !this.placePendingAutoLayout(active, active.pendingAutoLayout)
      )
        return { kind: 'failed', reason: 'illegal-destination' };
      if (active.liftedRoots.size > 0) {
        this.structureOverlay().batch(() => {
          for (const id of active.liftedRoots.keys())
            this.setRootPreviewParent(id, null, undefined, null);
        });
      }
      this.dwell.cancel();

      const effectiveGraph = this.effectiveGraph();
      const plan = measureDevWork(
        'drag.plan',
        () =>
          this.buildPlan(active, {
            terminal: true,
            graph: effectiveGraph,
          }),
        () => ({ ...this.timingDetails(), terminal: true }),
      );
      const nodeId = active.nodeId;
      const reparented = active.reparentedIds.size > 0;

      // ZERO-DISTANCE GUARD: an unchanged write would still re-bake tiles and push
      // a spurious undo entry. For a Duplicate the ghosts sit on their sources, so
      // a copy dropped onto its original writes nothing either.
      const placementFor = createParentPlacementFrame(
        this.context,
        effectiveGraph,
      );
      const moved = [...plan.worldTargets].some(([id, target]) => {
        const node = effectiveGraph.getNode(id);
        const transform = node?.components.transform;
        if (!transform) return true; // node gone: let the commit path handle it
        const world = placementFor(node.parentId).toWorld(transform, transform);
        // Preserve the original exact-world no-motion decision BEFORE applying
        // write normalization: authored fractional click positions are supported.
        if (target.x === world.x && target.y === world.y) return false;
        if (node.parentId === null) {
          // Page-root placement is identity. Decide no-op in the same authored
          // coordinate domain as updateComponent's transform writer; the world
          // preview may deliberately retain subpixel flow-child coordinates.
          const payload = normalizeTransformForWrite(node.type, {
            x: target.x,
            y: target.y,
          });
          // Preserve original no-action equivalence for signed zero; NaN
          // remains conservatively different without a special new policy.
          return payload.x !== transform.x || payload.y !== transform.y;
        }
        return target.x !== world.x || target.y !== world.y;
      });
      if (!reparented && !plan.reorder && !moved) {
        // No-op gesture: clear overlays without a commit. What a click selects is
        // `SelectionHandler`'s call, settled from the outcome.
        state.tryReleaseLock(nodeId);
        measureDevWork(
          'drag.release',
          () => this.release(),
          () => this.timingDetails(),
        );
        return { kind: 'no-change' };
      }

      // Preflight outside the atomic so a refused gesture leaves no history entry.
      const invariant = this.preflight(plan.parentTargets, effectiveGraph);
      if (invariant !== null) {
        state.tryReleaseLock(nodeId);
        measureDevWork(
          'drag.release',
          () => this.release(),
          () => this.timingDetails(),
        );
        return { kind: 'failed', reason: invariant };
      }

      const rootIds = this.carriedRootIds();
      const frame = plan.mode === 'Duplicate' ? this.duplicate : null;
      const destinationVersion = state.getGraph().getVersion();
      const stagingRevision = this.context.staging?.revision;
      // A holder, not a `let`: TypeScript narrows away callback assignments.
      const result: { failure: DragFailureReason | null } = {
        failure: null,
      };
      try {
        // The finalize replaces the primitive's default override write, inside its
        // single atomic.
        await active.gesture.commit(plan.mode, (graph) => {
          // Admission can wait behind another editor action on the same graph.
          const staging = this.context.staging;
          if (
            graph.getVersion() !== destinationVersion ||
            staging?.revision !== stagingRevision
          ) {
            for (const parentId of plan.parentTargets.values()) {
              if (!isLiveDestination(graph, staging, parentId)) {
                result.failure = 'illegal-destination';
                return;
              }
            }
          }
          graph.batchUpdate(() =>
            applyDragPlacementPlan(graph, {
              plan,
              state,
              placementFor,
              drawnSize: (id) =>
                this.multiSelect.getStartBox(
                  frame?.sourceByResult.get(id) ?? id,
                ),
              materializeDuplicates: frame
                ? (target) => {
                    const materialized = frame.forest.materialize(
                      target,
                      plan.rootPlacements,
                    );
                    result.failure = materialized.ok
                      ? null
                      : materialized.error.kind;
                    return materialized.ok;
                  }
                : null,
            }),
          );
        });
        if (plan.mode === 'Duplicate' && result.failure === null) {
          this.duplicateCommitted = true;
          if (frame) {
            // A copy whose original is unknown has no offset to repeat: the
            // duplicate is not remembered rather than remembered wrong.
            const pairs: { sourceId: string; copyId: string }[] = [];
            for (const copyId of frame.rootIds) {
              const sourceId = frame.sourceByResult.get(copyId);
              if (sourceId !== undefined) pairs.push({ sourceId, copyId });
            }
            if (pairs.length === frame.rootIds.length)
              state.rememberDuplicate?.(pairs);
          }
        }
      } finally {
        state.tryReleaseLock(nodeId);
        measureDevWork(
          'drag.release',
          () => this.release(),
          () => this.timingDetails(),
        );
      }
      if (result.failure !== null)
        return { kind: 'failed', reason: result.failure };
      return { kind: 'committed', operation: plan.mode, rootIds };
    } finally {
      if (!this.released) {
        this.dwell.cancel();
        measureDevWork(
          'drag.release',
          () => this.release(),
          () => this.timingDetails(),
        );
      }
    }
  }

  /**
   * Same document, same page, and (for a Duplicate) sources present and every
   * destination accepting its copy. Checked against the EFFECTIVE graph so the
   * ghost copy's descendants reach the relational validators.
   */
  private preflight(
    parentTargets: ReadonlyMap<string, string | null>,
    effectiveGraph: SceneGraphLike,
  ): DragFailureReason | null {
    const state = this.context.state;
    const graph = state.getGraph();
    if (graph !== this.beginGraph) return 'graph-changed';
    if (state.getActivePageId() !== this.beginPageId) return 'page-changed';
    if (!this.duplicateVisible) {
      for (const [id, parentId] of parentTargets) {
        if (
          parentId === null ||
          parentId === this.active?.originalParents.get(id)
        )
          continue;
        const parent = graph.getNode(parentId);
        const child = effectiveGraph.getNode(id);
        if (
          !parent ||
          !child ||
          this.context.staging?.isStaged(parentId) ||
          !canAcceptChildInGraph(effectiveGraph, parent, child)
        )
          return 'illegal-destination';
      }
      return null;
    }

    const frame = this.duplicate;
    if (!frame) return 'invalid-root-set';
    for (const { sourceId } of frame.forest.roots) {
      if (!graph.getNode(sourceId)) return 'missing-source';
    }
    for (const [resultId, parentId] of parentTargets) {
      // The page root accepts anything; `canAcceptChild` needs a concrete parent.
      if (parentId === null) continue;
      const parent = graph.getNode(parentId);
      if (!parent) return 'stale-source';
      const child = frame.overlay.getEffectiveNode(resultId);
      if (!child) return 'stale-source';
      if (
        this.context.staging?.isStaged(parentId) ||
        !canAcceptChildInGraph(effectiveGraph, parent, child)
      ) {
        return 'illegal-destination';
      }
    }
    return null;
  }

  /** What the gesture is carrying, this frame. */
  private subject(): DragSubject {
    const frame = this.duplicateVisible ? this.duplicate : null;
    return frame
      ? { mode: 'Duplicate', forest: frame.forest, rootIds: frame.rootIds }
      : { mode: 'Move', rootIds: this.multiSelect.getAllDraggedIds() };
  }

  /** The roots this gesture carries: the copies, else the dragged set. */
  private carriedRootIds(): readonly string[] {
    return this.subject().rootIds;
  }

  /**
   * Where each carried root stands: its effective parent and whether it may
   * be reparented at all. Owner: this gesture. Valid while the carried set,
   * the committed graph and the overlay are the ones it was read from (each
   * compared on every read); one entry per carried root; released with the
   * gesture. Reading it per sample instead cost every pointer move the size
   * of the selection.
   */
  private carriedPlacement(effectiveGraph: SceneGraphLike): CarriedPlacement {
    const rootIds = this.carriedRootIds();
    const graph = this.context.state.getGraph();
    const graphVersion = graph.getVersion();
    const overlayRevision = this.context.localScene.getRevision();
    const cached = this.placement.current;
    if (
      cached &&
      cached.rootIds === rootIds &&
      cached.graph === graph &&
      cached.graphVersion === graphVersion &&
      cached.overlayRevision === overlayRevision
    ) {
      return cached;
    }
    const all: CarriedRoot[] = [];
    const parented: CarriedRoot[] = [];
    const flowChildren: CarriedRoot[] = [];
    for (const id of rootIds) {
      const child = effectiveGraph.getNode(id);
      if (!child || !canReparentNode(child)) continue;
      const current = this.active?.liftedRoots.has(id)
        ? null
        : this.context.localScene.getEffectiveParent(id);
      if (current === undefined) continue;
      const root = { id, sourceId: this.sourceIdFor(id), current };
      all.push(root);
      if (current !== null) {
        parented.push(root);
        if (
          isCurrentFlexFlowChild(child) &&
          effectiveGraph.getNode(current)?.components.children?.flexLayout
        )
          flowChildren.push(root);
      }
    }
    // Whether a target accepts a root is a fact of the same snapshot, asked
    // again on every sample the pointer rests over that target.
    const accepted = new Map<string, Map<string, boolean>>();
    const next: CarriedPlacement = {
      rootIds,
      graph,
      graphVersion,
      overlayRevision,
      all,
      parented,
      stacked: false,
      flowChildren,
      accepts: (target, id) => {
        let byRoot = accepted.get(target.id);
        if (!byRoot) accepted.set(target.id, (byRoot = new Map()));
        let answer = byRoot.get(id);
        if (answer === undefined) {
          const child = effectiveGraph.getNode(id);
          answer =
            child !== undefined &&
            canAcceptChildInGraph(effectiveGraph, target, child);
          byRoot.set(id, answer);
        }
        return answer;
      },
    };
    this.placement.current = next;
    return next;
  }

  /** This gesture's snap targets for the mode on screen, prepared on first use. */
  private snapSession(graph: SceneGraphLike): DragSnapSession {
    const mode: DragMode = this.duplicateVisible ? 'Duplicate' : 'Move';
    let session = this.snapSessions.get(mode);
    if (!session) {
      // Anchored on the SOURCES (ghosts are not in the graph); a Duplicate
      // excludes nothing, so a copy can snap against its original.
      const anchorIds = this.multiSelect.getAllDraggedIds();
      session = this.snap.prepare(
        anchorIds,
        graph,
        mode === 'Duplicate' ? NO_SNAP_EXCLUSIONS : anchorIds,
      );
      this.snapSessions.set(mode, session);
    }
    return session;
  }

  /** The carried root whose grip anchors the gesture's translation. */
  private carriedPrimaryId(): string {
    const frame = this.duplicateVisible ? this.duplicate : null;
    return frame ? frame.primaryResultId : this.active!.nodeId;
  }

  /** The overlay that owns the carried element's structural claims. */
  private structureOverlay(): OwnedLocalScene {
    const frame = this.duplicateVisible ? this.duplicate : null;
    return frame ? frame.overlay : this.active!.overlay;
  }

  /**
   * Switch Move/Duplicate without re-anchoring, then apply the sample. Returns
   * true when it consumed the sample, including a refused switch that aborted.
   */
  private switchMode(next: DragMode, sample: DragSample): boolean {
    const active = this.active;
    if (!active) return false;
    const current: DragMode = this.duplicateVisible ? 'Duplicate' : 'Move';
    if (next === current) return false;
    const graph = this.effectiveGraph();
    const parentsBySource = new Map(
      this.carriedRootIds().map((id) => {
        const lift = active.liftedRoots.get(id);
        return [
          this.sourceIdFor(id),
          {
            parentId: lift ? null : (graph.getNode(id)?.parentId ?? null),
            basis: lift?.basis,
          },
        ] as const;
      }),
    );

    if (next === 'Duplicate') {
      const frame = this.ensureDuplicateFrame(active);
      if (!frame) return true;
      if (!this.projectDuplicate(frame)) return true;
      this.duplicateVisible = true;
      this.setDuplicateCursor(true);
    } else {
      // Clears only the copies' owner; Move claims live on another owner.
      this.duplicate?.overlay.clear();
      this.duplicateVisible = false;
      this.setDuplicateCursor(false);
    }

    this.restartPresenceFrame(active);
    active.pendingParents.clear();
    active.arrivalOpacity.clear();
    active.liftedRoots.clear();
    active.reparentedIds.clear();
    const projected = this.effectiveGraph();
    this.structureOverlay().batch(() => {
      for (const id of this.carriedRootIds()) {
        const sourceId = this.sourceIdFor(id);
        const previous = parentsBySource.get(sourceId);
        if (!previous) continue;
        const { parentId, basis } = previous;
        const child = projected.getNode(id);
        const parent = parentId ? projected.getNode(parentId) : null;
        if (
          child &&
          (parentId === null ||
            (parent && canAcceptChildInGraph(projected, parent, child)))
        ) {
          this.setRootPreviewParent(id, parentId, undefined, basis);
        }
      }
    });
    this.dwell.cancel();
    this.previewSample(sample);
    return true;
  }

  /** The copies, prepared lazily on first Duplicate sample and then reused. */
  private ensureDuplicateFrame(active: DragActive): DuplicateFrame | null {
    if (this.duplicate) return this.duplicate;
    const result = prepareDuplicateForest(
      this.context.state.getGraph(),
      active.sourceRootIds,
    );
    if (!result.ok) {
      this.abort(result.error.kind);
      return null;
    }
    const forest = result.prepared;
    const resultBySource = new Map(
      forest.roots.map(({ sourceId, resultId }) => [sourceId, resultId]),
    );
    const rootIds = forest.roots.map(({ resultId }) => resultId);
    const owner = Symbol('node-drag-duplicate');
    const frame: DuplicateFrame = {
      forest,
      owner,
      overlay: this.authoredScene.wrap(this.context.localScene.forOwner(owner)),
      resultBySource,
      sourceByResult: new Map(
        forest.roots.map(({ sourceId, resultId }) => [resultId, sourceId]),
      ),
      rootIds,
      selection: nodeSceneTargets(rootIds),
      primaryResultId: resultBySource.get(active.nodeId) ?? rootIds[0]!,
      defaultParentByResult: new Map(),
    };
    this.duplicate = frame;
    return frame;
  }

  /** Project the copies at the forest's default placement; presence carries them. */
  private projectDuplicate(frame: DuplicateFrame): boolean {
    // The capability in hand may have been retired by the last Option release.
    frame.overlay = this.authoredScene.wrap(
      this.context.localScene.forOwner(frame.owner),
    );
    const projected = frame.forest.project(frame.overlay, NO_PLACEMENT, {
      lastSiblingIndex: (parentId) =>
        this.context.localScene.getEffectiveChildEntries(parentId).at(-1)
          ?.index ?? null,
    });
    if (!projected.ok) {
      this.abort(projected.error.kind);
      return false;
    }
    if (frame.defaultParentByResult.size === 0) {
      for (const resultId of frame.rootIds) {
        frame.defaultParentByResult.set(
          resultId,
          frame.overlay.getEffectiveParent(resultId) ?? null,
        );
      }
    }
    return true;
  }

  /**
   * Restart the presence frame on the ids carried now: a live-edit session
   * cannot drop an override, so stale copies would otherwise keep publishing.
   */
  private restartPresenceFrame(active: DragActive): void {
    // Cancelling retires the overlay capability, so take a fresh one.
    active.gesture.cancel();
    active.overlay = this.authoredScene.wrap(
      this.context.localScene.forOwner(active.owner),
    );
    active.gesture = this.newGestureSession(active.overlay);
    active.gesture.begin(this.carriedRootIds());
  }

  private newGestureSession(overlay: OwnedLocalScene): NodeLiveEditSession {
    // 'presence' carries WORLD-coord overrides once a preview is published.
    return new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'drag',
      gestureId: this.authoredScenePreviewId,
    });
  }

  /**
   * Target, axis lock, snap and the dwell/reorder state machine into `active`.
   * Returns null when the carried element left the scene (nothing to preview).
   */
  private applySample(
    sample: DragSample,
    recheckDeparture = true,
  ): DragGuides | null {
    const active = this.active;
    if (!active) return null;
    publishAutoLayoutInsertion(this.context, null);
    active.lastSample = sample;
    active.pendingAutoLayout = null;

    const { nodeStartWorldX, nodeStartWorldY, cursorStartWorld } = active;
    const carriedId = this.carriedPrimaryId();
    const worldPoint = sample.pointerWorld;
    let dx = worldPoint.x - cursorStartWorld.x;
    let dy = worldPoint.y - cursorStartWorld.y;

    // Axis-lock: keep only the dominant axis.
    if (sample.modifiers.axisLock) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }

    let targetWorldX = nodeStartWorldX + dx;
    let targetWorldY = nodeStartWorldY + dy;

    // Snapping follows the constrained geometry; parent changes follow the physical cursor.
    const lockedCursor: Point = {
      x: cursorStartWorld.x + dx,
      y: cursorStartWorld.y + dy,
    };

    const graph = this.context.state.getGraph();
    const departure = this.currentDeparture(active);
    const effectiveGraph = departure?.graph ?? this.effectiveGraph();
    const node = effectiveGraph.getNode(carriedId);
    if (!node) return null;

    // Snap in both modes, anchored on the SOURCES (ghosts are not in the graph).
    // A Duplicate excludes nothing, so a copy can snap against its original.
    let guides: SnapLine[] = [];
    const snapped = { dx: 0, dy: 0 };
    const session = sample.modifiers.snapBypass
      ? undefined
      : this.snapSession(graph);
    if (session) {
      const combinedBounds =
        this.multiSelect.computeCombinedBounds(lockedCursor);
      const snapDelta = session.computeSnap(
        combinedBounds,
        graph,
        sample.modifiers.axisLock
          ? {
              allowedAxes: [
                Math.abs(worldPoint.x - cursorStartWorld.x) >=
                Math.abs(worldPoint.y - cursorStartWorld.y)
                  ? 'x'
                  : 'y',
              ],
            }
          : undefined,
        departure,
        // The roots share one drop target: the primary's parent names it.
        [this.context.localScene.getEffectiveParentId(carriedId) ?? null],
      );
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
      snapped.dx = snapDelta.dx;
      snapped.dy = snapDelta.dy;
      guides = snapDelta.guides;
    }

    active.lastTargetX = targetWorldX;
    active.lastTargetY = targetWorldY;

    const sameParent = this.originalAutoLayoutParent(effectiveGraph, active);
    // Spatial choice is shared; legality and manual Layers locks are per root.
    this.context.state.tryReleaseLocks(active.sourceRootIds, worldPoint);
    const targetParentId = measureDevWork(
      'drag.drop-target',
      () =>
        this.findDropTarget(
          effectiveGraph,
          active.excludeIds,
          sample,
          sameParent,
          departure,
        ),
      () => this.timingDetails(),
    );
    const targetParent = targetParentId
      ? effectiveGraph.getNode(targetParentId)
      : null;
    const isDifferentAutoLayout =
      !!targetParent?.components.children?.flexLayout &&
      targetParent.id !== sameParent;
    const locks = this.context.state.getLocks();
    const frame = createEffectiveTransformFrame(
      this.context.presence.getLocalPresence(),
    );
    const delta = {
      x: targetWorldX - nodeStartWorldX,
      y: targetWorldY - nodeStartWorldY,
    };
    active.pendingParents.clear();
    const leaving: string[] = [];
    let hasFlowArrival = false;
    const carried = this.carriedPlacement(effectiveGraph);
    // A root already at page level has nowhere to leave to, so with no drop
    // target under the pointer only the PARENTED roots are looked at: a drag
    // of a hundred thousand page roots across empty canvas visits none.
    const candidates = targetParent ? carried.all : carried.parented;
    if (candidates.length > 1) this.stackBackToFront(active, carried);
    for (const { id, sourceId, current } of candidates) {
      const protectedParent = active.outsideProtection.retains(
        sourceId,
        current,
        effectiveGraph,
        delta,
        frame,
      );
      if (targetParent?.id === current) continue;
      if (current && locks.isEnterLocked(sourceId, current)) continue;
      if (targetParent) {
        if (
          !carried.accepts(targetParent, id) ||
          locks.isEscapeLocked(sourceId, targetParent.id) ||
          !this.permitsGroupDragArrival(
            targetParent,
            sourceId,
            sample.modifiers.primary,
          )
        )
          continue;
        if (isDifferentAutoLayout) {
          const child = effectiveGraph.getNode(id);
          if (
            !child ||
            (!sample.modifiers.primary &&
              !fitsAutoLayoutDrop(child, targetParent))
          )
            continue;
          hasFlowArrival ||= isCurrentFlexFlowChild(child);
        }
        active.pendingParents.set(id, targetParent.id);
      } else if (current !== null && !protectedParent) {
        leaving.push(id);
      }
    }
    const returning =
      sameParent !== null &&
      targetParentId === sameParent &&
      active.pendingParents.size > 0;
    if (leaving.length > 0 || returning) {
      this.structureOverlay().batch(() => {
        for (const id of leaving) this.setRootPreviewParent(id, null);
        if (returning) {
          for (const id of active.pendingParents.keys())
            this.setRootPreviewParent(id, sameParent);
          active.pendingParents.clear();
        }
      });
      if (recheckDeparture && this.currentDeparture(active) !== departure)
        return this.applySample(sample, false);
    }

    const arrival =
      hasFlowArrival && targetParentId
        ? (this.prepareDepartureInsertion(
            departure,
            targetParentId,
          )?.(worldPoint) ??
          chooseAutoLayoutInsertion(this.context, targetParentId, worldPoint))
        : null;
    const reorderId =
      !arrival && targetParent?.components.children?.flexLayout
        ? this.carriedRootIds().find((id) => {
            const child = effectiveGraph.getNode(id);
            return (
              child?.parentId === targetParentId &&
              isCurrentFlexFlowChild(child)
            );
          })
        : undefined;
    active.flowTarget = arrival || reorderId ? targetParentId : null;
    if (reorderId && targetParentId) {
      this.reorderInAutoLayout(
        reorderId,
        worldPoint,
        targetParentId,
        graph,
        targetParentId === sameParent ? { x: dx, y: dy } : null,
      );
    } else {
      const reorder = active.reorderIntent;
      if (reorder) {
        const structureOverlay = this.structureOverlay();
        structureOverlay.batch(() => {
          for (const id of reorder.order) structureOverlay.releaseReorder(id);
        });
        active.reorderIntent = null;
      }
      active.siblingReflow = new Map();
    }

    const beforeArrival = this.context.localScene.getRevision();
    this.previewAutoLayoutArrivals(active, effectiveGraph, arrival !== null);
    if (arrival) {
      this.dwell.cancel();
      if (this.context.state.getSelection().dropTargetFrameId !== null)
        this.dropHighlight.set(null);
      // Entering an ancestor directly can itself lift a child out of an
      // inner layout. Publish the decision from that new hierarchy now.
      const current =
        beforeArrival !== this.context.localScene.getRevision()
          ? this.currentDeparture(active)
          : departure;
      if (current !== departure && recheckDeparture) {
        return this.applySample(sample, false);
      }
      const currentArrival =
        this.prepareDepartureInsertion(
          current,
          arrival.parentId,
        )?.(worldPoint) ?? arrival;
      active.pendingAutoLayout = { ...currentArrival, enteringParent: true };
      publishAutoLayoutInsertion(this.context, active.pendingAutoLayout);
    } else if (targetParentId !== null && active.pendingParents.size > 0) {
      this.dwell.schedule(targetParentId);
    } else {
      this.dwell.cancel();
    }
    if (!session) return { guides: [] };
    // A snap is shown or not made: where the guide would not be honest (a
    // flow slot places the layer, or the drop re-bases it in a turned or
    // scaled parent), the snap's correction is taken back with it.
    if (
      hasFlowArrival ||
      reorderId ||
      // Flow children can also retain their slot without a reorder, for
      // example when a parenting lock keeps them in their current container.
      carried.flowChildren.some(
        ({ id, current }) =>
          !active.pendingParents.has(id) &&
          this.context.localScene.getEffectiveParentId(id) === current,
      ) ||
      this.dropChangesParentBasis(active, effectiveGraph)
    ) {
      active.lastTargetX -= snapped.dx;
      active.lastTargetY -= snapped.dy;
      return { guides: [] };
    }
    return { guides, session };
  }

  /** Compare the axes of the preview and terminal parents, ignoring translation. */
  private dropChangesParentBasis(
    active: DragActive,
    graph: SceneGraphLike,
  ): boolean {
    if (active.pendingParents.size === 0 && active.liftedRoots.size === 0)
      return false;
    const { localScene, presence, worldTransformCache } = this.context;
    const frame = createEffectiveTransformFrame(presence.getLocalPresence());
    const affine = (parent: string | null) =>
      parent === null
        ? IDENTITY_AFFINE
        : resolveEffectiveWorldAffine(
            graph,
            worldTransformCache,
            parent,
            frame,
          );
    const changesBasis = (id: string, destination: string | null) => {
      const current = localScene.getEffectiveParentId(id) ?? null;
      if (current === destination) return false;
      const before = affine(current);
      const after = affine(destination);
      return (['a', 'b', 'c', 'd'] as const).some(
        (axis) => Math.abs(before[axis] - after[axis]) > 1e-9,
      );
    };
    for (const [id, destination] of active.pendingParents)
      if (changesBasis(id, destination)) return true;
    for (const id of active.liftedRoots.keys())
      if (!active.pendingParents.has(id) && changesBasis(id, null)) return true;
    return false;
  }

  private currentDeparture(
    active: DragActive,
  ): AutoLayoutDepartureProjection | null {
    if (this.duplicateVisible || active.reparentedIds.size === 0) {
      return null;
    }
    const graph = this.context.state.getGraph();
    const version = graph.getVersion();
    const overlayRevision = this.context.localScene.getRevision();
    const includeFixed = active.lastSample?.modifiers.snapBypass === false;
    const prepared = this.departureProjection.current;
    if (
      prepared?.graph === graph &&
      prepared.version === version &&
      prepared.overlayRevision === overlayRevision &&
      prepared.includeFixed === includeFixed
    ) {
      return prepared.projection;
    }
    const sourceParents = new Set<string>();
    for (const id of active.reparentedIds) {
      const parentId = active.originalParents.get(id);
      const source = this.context.localScene.getEffectiveNode(id);
      if (parentId && source && isCurrentFlexFlowChild(source)) {
        sourceParents.add(parentId);
      }
    }
    const projection =
      sourceParents.size > 0
        ? projectAutoLayoutDeparture(this.effectiveGraph(), sourceParents, {
            includeFixed,
          })
        : null;
    this.departureProjection.current = {
      graph,
      version,
      overlayRevision,
      includeFixed,
      projection,
    };
    return projection;
  }

  private prepareDepartureInsertion(
    projection: AutoLayoutDepartureProjection | null,
    parentId: string,
  ): ReturnType<typeof prepareAutoLayoutInsertion> {
    if (!projection?.affects(parentId)) return null;
    const prepared = this.departureInsertion.current;
    const stagingRevision = this.context.staging?.revision;
    if (
      prepared?.projection === projection &&
      prepared.parentId === parentId &&
      prepared.stagingRevision === stagingRevision
    ) {
      return prepared.choose;
    }
    const choose = prepareAutoLayoutInsertion(
      this.context,
      parentId,
      undefined,
      projection.graph,
    );
    this.departureInsertion.current = {
      projection,
      parentId,
      stagingRevision,
      choose,
    };
    return choose;
  }

  /** Keep hovering arrivals above the target's fill and clear of ancestor clips. */
  private previewAutoLayoutArrivals(
    active: DragActive,
    graph: SceneGraphLike,
    entering: boolean,
  ): void {
    if (!entering && active.arrivalOpacity.size === 0) return;
    const overlay = this.structureOverlay();
    overlay.batch(() => {
      for (const [id, opacity] of active.arrivalOpacity) {
        if (entering && active.pendingParents.has(id)) continue;
        if (this.duplicateVisible) {
          // A ghost's patch changes its projection; restore the prepared color.
          overlay.overrideNode(id, { appearance: { opacity } });
        } else {
          overlay.releaseOverride(id);
          if (active.originalParents.get(id) === null)
            overlay.releaseReorder(id);
        }
        active.arrivalOpacity.delete(id);
      }
      if (!entering) return;
      let frontIndex: string | null | undefined;
      for (const id of active.pendingParents.keys()) {
        if (active.arrivalOpacity.has(id)) continue;
        const node = graph.getNode(id);
        if (!node) continue;
        if (frontIndex === undefined) {
          frontIndex =
            this.context.localScene.getEffectiveChildEntries(null).at(-1)
              ?.index || null;
        }
        frontIndex = indexAfter(frontIndex);
        const { opacity } = node.components.appearance;
        this.setRootPreviewParent(id, null, frontIndex);
        overlay.overrideNode(id, { appearance: { opacity: opacity * 0.5 } });
        active.arrivalOpacity.set(id, opacity);
      }
    });
  }

  /** The plan for the last sample's state, rebuilt for every publish and the terminal. */
  private buildPlan(
    active: DragActive,
    { terminal, graph }: { terminal: boolean; graph: SceneGraphLike },
  ): DragPlacementPlan {
    const subject = this.subject();
    const worldTargets = new Map<string, Point>();
    const placementFor = createParentPlacementFrame(this.context, graph);

    // Emit a WORLD target, skipping a node that has vanished from the scene.
    // The target is what the commit writes: whole pixels in the parent's
    // space, unless an Auto Layout flow places the node (it writes no
    // position), its type keeps exact geometry, or it has not moved at all.
    const setTarget = (id: string, x: number, y: number): void => {
      const node = graph.getNode(id);
      if (!node) return;
      if (flexFlowParent(graph, id) === null) {
        const parentId = node.parentId;
        const { transform } = node.components;
        if (parentId === null) {
          // Root placement is identity. Normalize the very same local x/y
          // without allocating a placement adapter for every root in a drag.
          if (x !== transform.x || y !== transform.y) {
            const local = normalizeTransformForWrite(node.type, { x, y });
            x = local.x;
            y = local.y;
          }
        } else {
          const placement = placementFor(parentId);
          const current = placement.toWorld(transform, transform);
          if (x === current.x && y === current.y) {
            worldTargets.set(id, { x, y });
            return;
          }
          const local = normalizeTransformForWrite(
            node.type,
            placement.toLocal({ x, y }, node.components.transform),
          );
          const world = placement.toWorld(local, node.components.transform);
          x = world.x;
          y = world.y;
        }
      }
      worldTargets.set(id, { x, y });
    };

    // Other roots follow the primary's delta; the primary uses its target
    // verbatim, which is not always equal in floating point.
    const correctedDx = active.lastTargetX - active.nodeStartWorldX;
    const correctedDy = active.lastTargetY - active.nodeStartWorldY;

    if (subject.mode === 'Duplicate') {
      const frame = this.duplicate!;
      for (const { sourceId, resultId } of frame.forest.roots) {
        if (sourceId === active.nodeId) {
          setTarget(resultId, active.lastTargetX, active.lastTargetY);
          continue;
        }
        const start = this.multiSelect.getStartPositions().get(sourceId);
        if (!start) continue;
        setTarget(resultId, start.x + correctedDx, start.y + correctedDy);
      }
    } else {
      setTarget(active.nodeId, active.lastTargetX, active.lastTargetY);
      for (const [id, startWorld] of this.multiSelect.getStartPositions()) {
        setTarget(id, startWorld.x + correctedDx, startWorld.y + correctedDy);
      }
    }

    // Reflowed siblings are parent-local; lift them to WORLD.
    for (const [id, position] of active.siblingReflow) {
      const node = graph.getNode(id);
      if (!node?.parentId) continue;
      const world = placementFor(node.parentId).toWorld(
        position,
        node.components.transform,
      );
      setTarget(id, world.x, world.y);
    }

    const reorder: DragReorderPlacement | null = active.reorderIntent
      ? {
          parentId: active.reorderIntent.parentId,
          order: this.context.localScene
            .getEffectiveChildEntries(active.reorderIntent.parentId)
            .map(({ id }) => id),
        }
      : null;

    const rootPlacements = this.duplicateRootPlacements(
      graph,
      worldTargets,
      reorder,
      placementFor,
    );

    return buildDragPlacementPlan({
      mode: subject.mode,
      worldTargets,
      rootPlacements,
      parentTargets: new Map(
        this.carriedRootIds().flatMap((id) => {
          const node = graph.getNode(id);
          return node ? [[id, node.parentId] as const] : [];
        }),
      ),
      reorder,
      siblingReflow: active.siblingReflow,
      absorptions: terminal ? this.prepareAbsorptions(rootPlacements) : [],
      selection:
        subject.mode === 'Move'
          ? this.sourceSelection
          : this.duplicate!.selection,
    });
  }

  /**
   * Parent-local placement of each copy after the shared cursor target and
   * each root's legality have been resolved.
   */
  private duplicateRootPlacements(
    graph: SceneGraphLike,
    worldTargets: ReadonlyMap<string, Point>,
    reorder: DragReorderPlacement | null,
    placementFor: (parentId: string | null) => ParentPlacement,
  ): ReadonlyMap<string, DuplicateRootPlacement> {
    const placements = new Map<string, DuplicateRootPlacement>();
    const frame = this.duplicateVisible ? this.duplicate : null;
    if (!frame) return placements;
    const indices = new Map(reorder?.order.map((id, index) => [id, index]));

    for (const resultId of frame.rootIds) {
      const target = worldTargets.get(resultId);
      if (!target) continue;
      const parentId = graph.getNode(resultId)?.parentId ?? null;
      const index = indices.get(resultId);
      const transform = placementFor(parentId).toLocal(
        target,
        graph.getNode(resultId)?.components.transform,
      );
      placements.set(resultId, {
        parentId,
        transform,
        ...(index !== undefined && index >= 0 ? { index } : {}),
      });
    }
    return placements;
  }

  /**
   * Duplicate-only absorptions, prepared from the merged preview because
   * materialized nodes are unreadable through the transaction shadow.
   */
  private prepareAbsorptions(
    rootPlacements: ReadonlyMap<string, DuplicateRootPlacement>,
  ): readonly PreparedSiblingReparent[] {
    const frame = this.duplicateVisible ? this.duplicate : null;
    if (!frame || rootPlacements.size === 0) return [];
    const rootTransforms = new Map<string, Point>();
    for (const [id, placement] of rootPlacements) {
      if (placement.transform) rootTransforms.set(id, placement.transform);
    }
    return prepareSiblingAbsorptions(
      this.effectiveGraph(rootTransforms),
      frame.rootIds,
      this.active!.sourceRootIds,
    );
  }

  /**
   * Publish the plan as presence overrides: the full transform component with
   * the plan's WORLD x/y.
   */
  private publishPreview({ guides, session }: DragGuides): void {
    const active = this.active;
    if (!active) return;
    if (!session) this.snap.clearGuides();
    const guideStore = session
      ? this.context.getPlugin<SnapGuideStore>('snap')
      : undefined;
    // Guides measured against a departure projection go stale with it: the
    // store checks this token on read, including after another owner edits a layout input.
    const departure = guideStore && this.departureProjection.current;
    const sourcesAreCurrent = departure?.projection
      ? () =>
          this.departureProjection.current === departure &&
          this.context.state.getGraph().getVersion() === departure.version
      : undefined;
    // When what the guides were measured from changes under a still pointer
    // (a collaborator's edit, a reflow), the store asks for the same sample
    // again, so the snapped position and its guides stay one decision.
    const refresh = () => {
      const sample = this.active?.lastSample;
      if (!this.ended && sample) this.previewSample(sample);
    };
    const setGuides = guideStore
      ? (bounds: Bounds, writeError?: SnapWriteError) => {
          const aligned = reconcileSnapGuides(bounds, guides, writeError);
          const equalSpacing = session?.equalSpacing(bounds, writeError);
          if (!aligned.length && !equalSpacing?.length)
            guideStore.clearGuides();
          else
            guideStore.setGuides(aligned, {
              sourcesAreCurrent,
              refresh,
              equalSpacing,
            });
        }
      : undefined;
    const graph = this.effectiveGraph();
    const sourceCurrent =
      this.context.state.getGraph() === this.beginGraph &&
      graph.getVersion() === this.beginGraphVersion;
    const indexReady =
      sourceCurrent &&
      this.context.insertionIndexGraph === this.beginGraph &&
      this.context.insertionIndexVersion === this.beginGraphVersion;
    if (
      this.subject().mode === 'Move' &&
      !this.autoFitPreview.hasOtherPreviews() &&
      active.reparentedIds.size === 0 &&
      active.reorderIntent === null &&
      active.siblingReflow.size === 0 &&
      sourceCurrent
    ) {
      if (this.translation.current === null) {
        this.translation.current = {
          prepared: measureDevWork(
            'drag.prepare-translation',
            () =>
              PreparedDragTranslation.prepare({
                graph,
                sourceGraph: this.beginGraph,
                sourceVersion: this.beginGraphVersion,
                primaryId: active.nodeId,
                primaryStart: {
                  x: active.nodeStartWorldX,
                  y: active.nodeStartWorldY,
                },
                otherStarts: this.multiSelect.getStartPositions(),
                carriedIds: active.excludeIds,
                autoLayoutAffine: (id) =>
                  autoLayoutWorldAffine(this.context, graph, id),
              }),
            () => this.timingDetails(),
          ),
        };
      }
      const prepared = this.translation.current.prepared;
      if (prepared) {
        const frame = measureDevWork(
          'drag.project-translation',
          () =>
            prepared.project({ x: active.lastTargetX, y: active.lastTargetY }),
          () => this.timingDetails(),
        );
        measureDevWork(
          'drag.selection',
          () => this.applySelection(this.sourceSelection),
          () => this.timingDetails(),
        );
        // Position readout depends on the canonical source, whereas the rigid
        // query hint also requires a reconciled spatial index. Keep the exact
        // overrides map: it owns the prepared readout's frame provenance.
        active.gesture.previewPresenceFrame(
          indexReady
            ? frame.presence
            : {
                nodeIds: frame.presence.nodeIds,
                overrides: frame.presence.overrides,
                transformSpace: frame.presence.transformSpace,
              },
        );
        const presence = this.context.presence.getLocalPresence();
        if (presence) this.autoFitPreview.update(presence, graph);
        if (setGuides) {
          measureDevWork(
            'drag.guide-bounds',
            () =>
              setGuides(
                this.drawnGuideBounds(
                  active,
                  frame.presence.overrides.get(active.nodeId)?.transform,
                ),
                frame.writeError,
              ),
            () => ({
              roots: active.sourceRootIds.length,
              guides: guides.length,
            }),
          );
        }
        return;
      }
    } else {
      this.translationScope.clear();
    }
    const plan = measureDevWork(
      'drag.plan',
      () => this.buildPlan(active, { terminal: false, graph }),
      () => ({ ...this.timingDetails(), terminal: false }),
    );
    measureDevWork(
      'drag.selection',
      () => this.applySelection(plan.selection),
      () => this.timingDetails(),
    );
    const rigidSource =
      plan.mode === 'Move' &&
      plan.worldTargets.size === this.multiSelect.getAllDraggedIds().length &&
      active.reparentedIds.size === 0 &&
      !plan.reorder &&
      active.siblingReflow.size === 0 &&
      indexReady
        ? {
            graph: this.beginGraph,
            version: this.beginGraphVersion,
            carriedIds: active.excludeIds,
            primaryId: active.nodeId,
            primaryStart: {
              x: active.nodeStartWorldX,
              y: active.nodeStartWorldY,
            },
            otherStarts: this.multiSelect.getStartPositions(),
            dx: active.lastTargetX - active.nodeStartWorldX,
            dy: active.lastTargetY - active.nodeStartWorldY,
          }
        : undefined;
    const preview = measureDevWork(
      'drag.build-presence',
      () => buildDragPreview(graph, plan, rigidSource),
      () => ({ targets: plan.worldTargets.size }),
    );
    if (preview) {
      active.gesture.previewPresenceFrame(preview);
      const presence = this.context.presence.getLocalPresence();
      if (presence) this.autoFitPreview.update(presence, graph);
    }
    if (!setGuides) return;
    measureDevWork(
      'drag.guide-bounds',
      () => {
        let hasRoots = false;
        // What the whole-pixel write moved each root off the exact snapped
        // translation; a guide short by that much is still a snap.
        const writeError = { x: 0, y: 0 };
        const startPositions = this.multiSelect.getStartPositions();
        for (const id of this.duplicateVisible
          ? (this.duplicate?.rootIds ?? [])
          : active.sourceRootIds) {
          const target = plan.worldTargets.get(id);
          const node = target ? graph.getNode(id) : null;
          if (!target || !node) continue;
          const sourceId = this.sourceIdFor(id);
          const start =
            sourceId === active.nodeId
              ? { x: active.nodeStartWorldX, y: active.nodeStartWorldY }
              : startPositions.get(sourceId);
          if (start) {
            writeError.x = Math.max(
              writeError.x,
              Math.abs(
                target.x -
                  start.x -
                  (active.lastTargetX - active.nodeStartWorldX),
              ),
            );
            writeError.y = Math.max(
              writeError.y,
              Math.abs(
                target.y -
                  start.y -
                  (active.lastTargetY - active.nodeStartWorldY),
              ),
            );
          }
          hasRoots = true;
        }
        if (hasRoots)
          setGuides(
            this.drawnGuideBounds(
              active,
              plan.worldTargets.get(this.carriedPrimaryId()),
            ),
            writeError,
          );
        else guideStore?.clearGuides();
      },
      () => ({
        roots: active.sourceRootIds.length,
        guides: guides.length,
      }),
    );
  }

  /**
   * The box the carried layers are drawn in once written: the box the snap
   * measured (turned layers by their drawn corners), moved with the primary
   * root to where its write put it. Every root moves by the same delta, up to
   * the write's own rounding, which the reconcile tolerates.
   */
  private drawnGuideBounds(
    active: DragActive,
    writtenPrimary: { x: number; y: number } | undefined,
  ): Bounds {
    const snapped = this.multiSelect.computeCombinedBounds({
      x:
        active.cursorStartWorld.x + active.lastTargetX - active.nodeStartWorldX,
      y:
        active.cursorStartWorld.y + active.lastTargetY - active.nodeStartWorldY,
    });
    if (!writtenPrimary) return snapped;
    return {
      ...snapped,
      x: snapped.x + writtenPrimary.x - active.lastTargetX,
      y: snapped.y + writtenPrimary.y - active.lastTargetY,
    };
  }

  /** Select the plan's selection, only when it changes. */
  private applySelection(selection: readonly SceneTarget[]): void {
    if (selection === this.appliedSelection) return;
    const key = selection.map(sceneTargetKey).join('\0');
    this.appliedSelection = selection;
    if (key === this.appliedSelectionKey) return;
    this.appliedSelectionKey = key;
    this.context.state.select(selection, 'preview');
  }

  /** Reselect the sources when copies were shown but not landed; a no-op otherwise. */
  private restoreSourceSelection(): void {
    const active = this.active;
    if (!active) return;
    if (this.duplicateCommitted) return;
    // Filter against the BEGIN graph: after a document swap the current one
    // would find no sources and clear the selection.
    measureDevWork(
      'drag.selection',
      () =>
        this.applySelection(
          nodeSceneTargets(
            this.multiSelect
              .getAllDraggedIds()
              .filter((id) => this.beginGraph.getNode(id)),
          ),
        ),
      () => this.timingDetails(),
    );
  }

  private originalAutoLayoutParent(
    graph: SceneGraphLike,
    active: DragActive,
  ): string | null {
    if (this.duplicateVisible) return null;
    const parentId = active.originalParents.get(active.nodeId);
    if (!parentId) return null;
    const layout = graph.getNode(parentId)?.components.children?.flexLayout;
    return layout &&
      active.sourceRootIds.every(
        (id) => active.originalParents.get(id) === parentId,
      )
      ? parentId
      : null;
  }

  private findDropTarget(
    graph: SceneGraphLike,
    excludeIds: Set<string>,
    sample: DragSample,
    reorderContainer: string | null,
    departure: AutoLayoutDepartureProjection | null,
  ): string | null {
    const roots = this.carriedRootIds();
    const canPlace = roots.some((id) => {
      const child = graph.getNode(id);
      if (!child) return false;
      return (
        canReparentNode(child) ||
        Boolean(
          child.parentId &&
          graph.getNode(child.parentId)?.components.children?.flexLayout,
        )
      );
    });
    if (!canPlace) return null;
    const copies = this.duplicateVisible
      ? this.duplicate?.sourceByResult
      : undefined;
    const excluded = copies
      ? { has: (id: string) => excludeIds.has(id) || copies.has(id) }
      : excludeIds;
    return findCanvasInsertionTarget(this.context, graph, sample.pointerWorld, {
      excluded,
      reorderContainer,
      projectedCandidates: departure?.query,
      accepts: (target) => {
        if (sample.modifiers.primary || target.id === reorderContainer)
          return true;
        if (target.type === 'group') {
          return roots.some((id) =>
            this.permitsGroupDragArrival(target, this.sourceIdFor(id), false),
          );
        }
        if (!target.components.children?.flexLayout) {
          return this.fitsOrdinaryDragTarget(graph, target);
        }
        return roots.some((id) => {
          const child = graph.getNode(id);
          return (
            child !== undefined &&
            (child.parentId === target.id ||
              (canReparentNode(child) && fitsAutoLayoutDrop(child, target)))
          );
        });
      },
      // The gesture's presence overrides its carried roots (all excluded)
      // unless a reorder also previews displaced siblings.
      excludesPresence: this.active?.siblingReflow.size === 0,
    });
  }

  /** Staying in a frame is valid even if the existing selection protrudes. */
  private fitsOrdinaryDragTarget(
    graph: SceneGraphLike,
    target: BaseNode,
  ): boolean {
    if (!isNestedOrdinaryFrame(graph, target)) return true;
    const roots = this.carriedRootIds();
    if (roots.every((id) => this.originalParentOf(id) === target.id))
      return true;
    // Measure the stable source orientation and spacing. A temporary reparent
    // during the gesture is a consequence of this test, so it must not feed it.
    return fitsOrdinaryFrameDrop(graph, target, roots, (id) =>
      this.multiSelect.getStartBox(this.sourceIdFor(id)),
    );
  }

  /** Groups can keep their existing children. Normal canvas entry targets frames. */
  private permitsGroupDragArrival(
    target: BaseNode,
    sourceId: string,
    force: boolean,
  ): boolean {
    return (
      target.type !== 'group' ||
      force ||
      this.active?.originalParents.get(sourceId) === target.id
    );
  }

  private sourceIdFor(id: string): string {
    return this.duplicateVisible
      ? (this.duplicate?.sourceByResult.get(id) ?? id)
      : id;
  }

  private originalParentOf(id: string): string | null {
    return this.duplicateVisible
      ? (this.duplicate?.defaultParentByResult.get(id) ?? null)
      : (this.active?.originalParents.get(id) ?? null);
  }

  /**
   * Preview a reorder within the auto-layout parent via fractional overlay
   * indices, and record the full sibling order for the commit.
   */
  private reorderInAutoLayout(
    nodeId: string,
    pointer: Point,
    parentId: string,
    graph: SceneGraphLike,
    sameParentDelta: Point | null,
  ): void {
    const parent = graph.getNode(parentId);
    const effectiveGraph = this.effectiveGraph();
    if (
      !parent ||
      !hasComponent(parent, 'children') ||
      !canInsertAutoLayoutChild(effectiveGraph, parentId, this.context.staging)
    )
      return;

    const entries = this.context.localScene.getEffectiveChildEntries(parentId);
    const siblings = entries.map((entry) => entry.id);

    const selected = new Set(
      this.carriedRootIds().filter(
        (id) => this.context.localScene.getEffectiveParentId(id) === parentId,
      ),
    );
    // Off-canvas siblings keep their structural slots, just like absolute children.
    const staging = this.context.staging;
    const flowIds = canvasLayoutChildren(entries, staging)
      .filter(({ node }) => isCurrentFlexFlowChild(node))
      .map(({ id }) => id);
    const flowIdSet = new Set(flowIds);
    const draggedIds = flowIds.filter((id) => selected.has(id));
    const draggedIdSet = new Set(draggedIds);
    let reorderSlot: number | null = null;
    if (sameParentDelta) {
      const version = graph.getVersion();
      let prepared = this.settledAutoLayout.current;
      if (
        prepared?.graph !== graph ||
        prepared.version !== version ||
        prepared.stagingRevision !== staging?.revision ||
        prepared.parentId !== parentId
      ) {
        const scene = this.context.localScene;
        const { owner } = this.structureOverlay();
        const readNode = (id: string) =>
          scene.getEffectiveNodeExcluding(id, owner);
        const childIds = scene.getEffectiveChildrenExcluding(parentId, owner);
        const children = childIds.flatMap((id) => {
          const child = readNode(id);
          return child ? [child] : [];
        });
        const ancestorId = scene.getEffectiveParentExcluding(parentId, owner);
        const ancestor = ancestorId ? readNode(ancestorId) : undefined;
        const inputs = new Set([parentId, ...childIds]);
        if (ancestorId) inputs.add(ancestorId);
        prepared = {
          graph,
          version,
          parentId,
          inputs,
          stagingRevision: staging?.revision,
          chooseSlot: prepareAutoLayoutReorderSlot(
            readNode(parentId),
            canvasLayoutChildren(children, staging),
            ancestor?.components.children?.flexLayout ?? null,
          ),
        };
        this.settledAutoLayout.current = prepared;
      }
      reorderSlot =
        prepared.chooseSlot?.(
          selected,
          sameParentDelta,
          autoLayoutWorldAffine(this.context, effectiveGraph, parentId),
        ) ?? null;
    }
    const insertion =
      reorderSlot === null
        ? chooseAutoLayoutInsertion(this.context, parentId, pointer, selected)
        : null;
    const slot = reorderSlot ?? insertion?.flowSlot;
    if (slot === undefined) return;
    const flowOrder = flowIds.filter((id) => !selected.has(id));
    flowOrder.splice(slot, 0, ...draggedIds);
    let flowCursor = 0;
    const active = this.active!;
    const enteringParent = [...selected].some((id) => {
      const original = this.duplicateVisible
        ? this.duplicate?.defaultParentByResult.get(id)
        : active.originalParents.get(id);
      return original !== parentId;
    });
    // Non-flow siblings keep their slots; only flow slots are refilled.
    const newOrder = enteringParent
      ? siblings.filter((id) => !draggedIdSet.has(id))
      : siblings.map((id) =>
          flowIdSet.has(id) ? flowOrder[flowCursor++]! : id,
        );
    if (enteringParent) {
      // A new child takes the decided structural slot, not its inherited
      // index; the commit replays the order because moveNode appends.
      if (!insertion) return;
      newOrder.splice(insertion.structuralIndex, 0, ...draggedIds);
      active.reorderIntent = { parentId, order: newOrder };
    }

    const publishReflow = () => {
      const layout = this.reflowSiblings(parentId, graph);
      if (!layout || !enteringParent) return;
      const input = autoLayoutInsertionInput(this.context, parentId, {
        layout,
      });
      const preview =
        input &&
        carriedAutoLayoutInsertion(
          input,
          parentId,
          slot,
          newOrder.indexOf(nodeId),
        );
      if (preview)
        publishAutoLayoutInsertion(this.context, {
          ...preview,
          enteringParent: true,
        });
    };
    // Re-publish even when the structural order is already identical.
    if (newOrder.every((id, index) => siblings[index] === id)) {
      publishReflow();
      return;
    }

    const indices = new Map(entries.map((entry) => [entry.id, entry.index]));
    const indexOf = (id: string): string | null => indices.get(id) ?? null;
    const structureOverlay = this.structureOverlay();
    // Re-index each flow run between non-flow anchors, so preview and commit
    // agree on the full order.
    structureOverlay.batch(() => {
      for (let start = 0; start < newOrder.length;) {
        if (!flowIdSet.has(newOrder[start]!)) {
          start++;
          continue;
        }
        let end = start + 1;
        while (end < newOrder.length && flowIdSet.has(newOrder[end]!)) end++;
        let prevIndex = start > 0 ? indexOf(newOrder[start - 1]!) : null;
        const nextIndex =
          end < newOrder.length ? indexOf(newOrder[end]!) : null;
        for (let index = start; index < end; index++) {
          const fractional = indexBetween(prevIndex, nextIndex);
          const id = newOrder[index]!;
          // Reparent claims own their index; write to the channel the merged view reads.
          if (enteringParent && draggedIdSet.has(id)) {
            structureOverlay.reparent(id, parentId, fractional);
          } else {
            structureOverlay.reorder(id, fractional);
          }
          prevIndex = fractional;
        }
        start = end;
      }
    });
    active.reorderIntent = { parentId, order: newOrder };

    publishReflow();
  }

  /**
   * Lay out the merged (reorder-aware) child order and record displaced
   * siblings' parent-local positions. Carried nodes are skipped so they keep
   * floating; the frame's own size is not overridden mid-drag.
   */
  private reflowSiblings(
    parentId: string,
    graph: SceneGraphLike,
  ): AutoLayoutInsertionLayout | null {
    const active = this.active;
    if (!active) return null;
    const frame = graph.getNode(parentId);
    if (!frame || !hasComponent(frame, 'children')) return null;

    const version = graph.getVersion();
    const overlayRevision = this.context.localScene.getRevision();
    const carriedIds = this.carriedRootIds();
    const previous = this.previewAutoLayout.current;
    if (
      previous?.graph === graph &&
      previous.version === version &&
      previous.overlayRevision === overlayRevision &&
      previous.stagingRevision === this.context.staging?.revision &&
      previous.parentId === parentId &&
      previous.carried === carriedIds
    ) {
      active.siblingReflow = previous.reflow;
      return previous.layout;
    }
    const children = canvasLayoutChildren(
      this.context.localScene.getEffectiveChildEntries(parentId),
      this.context.staging,
    ).map(({ node }) => node);
    const authored = createRuntimeFlexState(
      frame,
      children,
      { surface: 'drag-preview', revision: 'crystal-flex-1' },
      undefined,
      undefined,
      graph.getParent(parentId)?.components.children?.flexLayout ?? null,
    );
    if (!authored) return null;
    const canonical = canonicalizeFlexState(authored);
    if (
      canonical.diagnostics.length > 0 ||
      canonical.truncatedDiagnosticCount > 0
    ) {
      return null;
    }
    const resolution = resolveFlexLayout(canonical.state);
    if (resolution.diagnostics.length > 0) return null;

    const carried = new Set(carriedIds);
    const reflow = new Map<string, Point>();
    for (const child of children) {
      // The carried nodes float under the cursor, never pin them to a flow slot.
      if (carried.has(child.id)) continue;
      const position = resolution.items.get(child.id);
      if (!position) continue;
      const drawn = child.components.transform;
      const authored = graph.getNode(child.id)?.components.transform;
      if (
        position.x === drawn.x &&
        position.y === drawn.y &&
        position.x === authored?.x &&
        position.y === authored.y
      ) {
        continue;
      }
      reflow.set(child.id, { x: position.x, y: position.y });
    }
    active.siblingReflow = reflow;
    const layout = { children, resolution };
    this.previewAutoLayout.current = {
      graph,
      version,
      overlayRevision,
      stagingRevision: this.context.staging?.revision,
      parentId,
      carried: carriedIds,
      layout,
      reflow,
    };
    return layout;
  }

  private setRootPreviewParent(
    id: string,
    parentId: string | null,
    index?: string,
    /** Reuse the floating basis on mode switch; null ends the root preview. */
    inheritedBasis?: DragAncestorBasis | null,
  ): void {
    publishAutoLayoutInsertion(this.context, null);
    // A batched overlay write is not announced until its batch closes.
    this.placementScope.clear();
    const active = this.active;
    if (!active) return;
    const original = this.originalParentOf(id);
    const overlay = this.structureOverlay();
    const previousLift = active.liftedRoots.get(id);
    const floating = parentId === null && inheritedBasis !== null;
    const basis =
      floating && !previousLift
        ? (inheritedBasis ?? readDragAncestorBasis(this.effectiveGraph(), id))
        : [];
    const lift = floating
      ? (previousLift ??
        (basis.length > 0
          ? createDragLift(
              basis,
              overlay,
              index ??
                indexAfter(
                  this.context.localScene.getEffectiveChildEntries(null).at(-1)
                    ?.index ?? null,
                ),
            )
          : null))
      : null;
    // Track the document destination independently of the temporary
    // hierarchy shared with the drawing and collaboration previews.
    if (parentId === original) {
      active.reparentedIds.delete(id);
    } else {
      active.reparentedIds.add(id);
      active.outsideProtection.forget(this.sourceIdFor(id));
    }
    if (lift) {
      if (previousLift && index !== undefined)
        overlay.addGhost(lift.root, null, index);
      if (!previousLift) overlay.reparent(id, lift.parentId);
      active.liftedRoots.set(id, lift);
    } else {
      // Ghosts own their parent directly; releasing a claim only restores real nodes.
      if (this.duplicateVisible || parentId !== original) {
        overlay.reparent(id, parentId, index);
      } else {
        overlay.releaseReparent(id);
        if (index !== undefined) overlay.reorder(id, index);
      }
      if (previousLift) {
        // Move the carried node out first, then retire each published ghost.
        const { frameIds } = previousLift;
        for (let frame = frameIds.length - 1; frame >= 0; frame--) {
          overlay.remove(frameIds[frame]!);
        }
        active.liftedRoots.delete(id);
      }
    }
    if (id === this.carriedPrimaryId()) {
      if (parentId === null) this.dropHighlight.set(null);
    }
  }

  /** Release everything the gesture holds. Idempotent; every exit lands here. */
  private release(): void {
    if (this.released) return;
    this.released = true;
    try {
      if (this.duplicateVisible) {
        this.setDuplicateCursor(false);
      }
      publishAutoLayoutInsertion(this.context, null);
      // Before the projection goes, so a ghost is never left selected.
      this.restoreSourceSelection();
      // Nulls the presence frame and releases the session's reparent/reorder
      // claims (same owner). Idempotent after commit.
      this.active?.gesture.cancel();
      this.duplicate?.overlay.clear();
      this.duplicate = null;
      this.duplicateVisible = false;
      this.dropHighlight.set(null);
      this.snap.clearGuides();
      this.multiSelect.clear();
      this.sourceSelection = [];
      this.appliedSelection = null;
      this.appliedSelectionKey = '';
      this.cursor.end();
      this.active = null;
    } finally {
      this.terminalScope.dispose();
    }
  }

  private setDuplicateCursor(active: boolean): void {
    const manager = this.context.getPlugin<{
      setTemporary(cursor: string): void;
      resetTemporary(): void;
    }>('cursorManager');
    if (active) manager?.setTemporary(DUPLICATE_CURSOR);
    else manager?.resetTemporary();
  }

  /** Set up the carried state for the press this gesture was armed with. */
  private beginDrag(origin: NodeDragOrigin): void {
    const worldPoint = origin.anchorWorld;
    const effectiveGraph = this.effectiveGraph();
    const rootIds = filterToTopLevel(effectiveGraph, origin.rootIds);
    const roots = new Set(rootIds);
    let nodeId = origin.primaryId;
    while (!roots.has(nodeId)) {
      const parent = effectiveGraph.getNode(nodeId)?.parentId;
      if (!parent) return;
      nodeId = parent;
    }
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return;
    // Capture the drawn placement, including another owner's parent projection.
    // Mixing a canonical start with an effective finish invents movement and
    // offsets the first real drag sample by the outstanding projection.
    const worldPos = this.multiSelect.init(
      nodeId,
      worldPoint,
      rootIds,
      effectiveGraph,
    );

    const owner = Symbol('node-drag');
    const overlay = this.authoredScene.wrap(
      this.context.localScene.forOwner(owner),
    );
    const gesture = this.newGestureSession(overlay);
    // Arm ownership now, but publish no drag presence while this is still a
    // click. The first preview after DragTracker's threshold hides the chrome.
    gesture.begin();

    this.active = {
      gesture,
      owner,
      overlay,
      nodeId,
      sourceRootIds: rootIds,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set(this.multiSelect.getExcludedIds()),
      lastTargetX: worldPos.x,
      lastTargetY: worldPos.y,
      originalParents: new Map(
        rootIds.map((id) => [id, effectiveGraph.getNode(id)?.parentId ?? null]),
      ),
      reparentedIds: new Set(),
      outsideProtection: new DragOutsideParentProtection(
        this.context,
        effectiveGraph,
        rootIds,
        worldPoint,
      ),
      pendingParents: new Map(),
      pendingAutoLayout: null,
      flowTarget: null,
      targetGraphVersion: -1,
      targetOverlayRevision: -1,
      targetStagingRevision: undefined,
      liftedRoots: new Map(),
      stackingRank: null,
      arrivalOpacity: new Map(),
      reorderIntent: null,
      siblingReflow: new Map(),
      cursorStartWorld: { x: worldPoint.x, y: worldPoint.y },
      lastSample: null,
    };

    // Seeded with the Move selection, so a pure Move never writes a selection.
    this.sourceSelection = nodeSceneTargets(
      this.multiSelect.getAllDraggedIds(),
    );
    this.appliedSelection = this.sourceSelection;
    this.appliedSelectionKey = this.sourceSelection
      .map(sceneTargetKey)
      .join('\0');

    this.cursor.begin(worldPoint);
    this.dropHighlight.set(null);
  }

  /** Read adapter that mirrors owner-scoped nodes, parents, and child order. */
  private effectiveGraph(
    rootTransforms: ReadonlyMap<string, { x: number; y: number }> = new Map(),
  ): SceneGraphLike {
    return this.autoFitPreview.readSource(rootTransforms);
  }
}

/** The terminal write from the frozen plan: the only place the document changes. */
function applyDragPlacementPlan(
  graph: SceneGraphLike,
  input: {
    readonly plan: DragPlacementPlan;
    readonly state: SharedEngineContext['state'];
    readonly placementFor: (parentId: string | null) => ParentPlacement;
    /** The size a carried root (or a copy's source) was drawn at on press. */
    readonly drawnSize: (
      id: string,
    ) => { readonly width: number; readonly height: number } | undefined;
    /** Writes the copies, or `null` for a Move. Returns whether it succeeded. */
    readonly materializeDuplicates: ((graph: SceneGraphLike) => boolean) | null;
  },
): void {
  const { plan, state } = input;
  const duplicating = plan.mode === 'Duplicate';
  const departedParents = new Set<string>();
  // Roots that land under a new parent (every copy does).
  const placedRoots = new Set<string>(
    duplicating ? plan.rootPlacements.keys() : [],
  );

  // 1. Materialize the copies in their FINAL state: new nodes are invisible
  // through the shadow until the atomic closes. A refused forest stops the plan.
  if (input.materializeDuplicates && !input.materializeDuplicates(graph)) {
    return;
  }
  // Reparent all eligible roots before converting their world positions.
  // Siblings go back to front, so they stay stacked as they were.
  if (!duplicating) {
    const moving: BaseNode[] = [];
    for (const [id, parentId] of plan.parentTargets) {
      const node = graph.getNode(id);
      if (node && node.parentId !== parentId) moving.push(node);
    }
    for (const { id, parentId } of orderedSiblingNodes(graph, moving)) {
      state.moveNode(id, plan.parentTargets.get(id) ?? null);
      placedRoots.add(id);
      if (parentId) departedParents.add(parentId);
    }
  }
  // 3. WORLD targets → LOCAL against each node's now-final parent. Placed roots
  //    were already authored in step 1.
  for (const [id, target] of plan.worldTargets) {
    if (plan.rootPlacements.has(id)) continue;
    const placement = readNodePlacement(graph, id);
    if (!placement) continue;
    const { x, y } = input
      .placementFor(placement.parentId)
      .toLocal(target, placement.transform);
    state.updateComponent(id, 'transform', { x, y });
  }
  // A Fill child that left its Auto Layout keeps its drawn size, as Fixed.
  for (const id of placedRoots)
    fixFillOutsideAutoLayout(graph, id, input.drawnSize(id));
  // 4. Apply the recorded auto-layout reorder (if the parent still holds exactly
  //    the recorded sibling set: guards against a stale order).
  const reorder = plan.reorder;
  if (reorder) {
    const live = new Set(graph.getChildIdsLive(reorder.parentId));
    if (
      live.size === reorder.order.length &&
      reorder.order.every((id) => live.has(id))
    ) {
      graph.reorderChildren(reorder.parentId, reorder.order);
    }
  }
  for (const parentId of departedParents) pruneEmptyAncestors(graph, parentId);
  // 6. Absorption in the same undo step; duplicates use prepared plans.
  for (const prepared of plan.absorptions) {
    applyPreparedSiblingReparent(graph, prepared);
  }
  // Every carried section absorbs, whichever layer the pointer grabbed, and
  // none takes a layer carried with it.
  if (!duplicating) absorbAfterPlacing(graph, plan.parentTargets.keys());
}

/** Begin one canvas drag from a resolved {@link NodeDragOrigin}; never hit-tests. */
export function startCanvasNodeDrag(
  context: SharedEngineContext,
  origin: NodeDragOrigin,
): CanvasNodeDragSession {
  return new CanvasNodeDrag(context, origin);
}
