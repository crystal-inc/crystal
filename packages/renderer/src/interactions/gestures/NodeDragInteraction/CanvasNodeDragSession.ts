/**
 * ONE CANVAS DRAG, from the press that armed it to the single act that ends it.
 *
 * The session is the gesture; `NodeDragInteraction` above it is only the
 * adapter that turns pointer and key events into {@link DragSample}s. That
 * split is the point: a modifier pressed without the pointer moving is not a
 * special case here, it is simply the next sample at the same position, and the
 * threshold, the axis lock, the snap, the dwell, the auto-layout reorder, the
 * sibling reflow, the placement and the one labeled commit are all decided in
 * this one place from those samples.
 *
 * OPTION IS A MODE, NOT AN ARMING. Every sample says whether the gesture is
 * currently a Move or a Duplicate, so the key can go down and come up as often
 * as the user likes and the gesture follows. Both modes measure from the SAME
 * frozen anchor — the press — so switching between them never moves the thing
 * under the cursor, and neither one is off the snap grid: Option changes WHAT
 * is carried and nothing else. The copies are prepared ONCE, on the first
 * post-threshold Duplicate sample, and reused for the rest of the gesture, so a
 * toggled key never mints a second set of ids.
 *
 * THE OVERLAY MODEL IS UNCHANGED. Nothing here writes the document until the
 * terminal: translation rides presence as a WORLD override per node, structure
 * rides an owner-scoped `LocalScene` claim, the duplicate forest is projected
 * as ghosts into a second owner-scoped claim, and the graph learns about the
 * gesture exactly once, inside `gesture.commit(<mode>, …)`. A cancelled drag
 * therefore snaps back with nothing to undo, because there was never anything
 * to undo.
 *
 * THE TERMINAL IS ONE-SHOT. `finish` freezes the last sample's plan — and the
 * mode and the history label with it — synchronously, before its first `await`,
 * so a modifier release or a second pointer event racing the commit cannot
 * change what is being written. Every later terminal call returns that same
 * promise, and every later sample is ignored.
 */
import {
  getParentWorldOffset,
  getWorldTransform,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import {
  findDropTargetContainer,
  indexBetween,
  nodeSceneTargets,
  sceneTargetKey,
  type OverlayOwner,
  type OwnedLocalScene,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  canAcceptChildInGraph,
  hasComponent,
} from '@repo/engine/nodes';
import {
  applyPreparedSiblingReparent,
  maybeAbsorbAfterPlace,
  prepareDuplicateForest,
  prepareSiblingAbsorption,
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
  type FlexLayout,
} from '@repo/engine/layout';
import type { CanvasModifiers } from '@repo/shared';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { NodeComponentOverride } from '../../../core/PresenceProvider';
import { effectiveSceneGraph } from '../../../rendering/helpers/effectiveSceneGraph';
import { NodeLiveEditSession } from '../../NodeLiveEditSession';
import { DragTracker } from '../../helpers/DragTracker';
import type { InteractionCancelReason } from '../../InteractionLayer';
import type { NodeDragOrigin } from './NodeDragOrigin';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper } from './DragSnapHelper';
import { resolveAutoLayoutInsertionIndex } from './autoLayoutInsertion';
import {
  buildDragPlacementPlan,
  type DragMode,
  type DragPlacementPlan,
  type DragReorderPlacement,
} from './DragPlacementPlan';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../../config';

/**
 * Why a drag ended without landing anything.
 *
 * The layer's own cancellation vocabulary, reused rather than restated: the
 * causes a canvas gesture can be aborted by are decided by the input layer, and
 * a second list here would be a second answer to the same question.
 */
export type DragCancelCause = InteractionCancelReason;

/**
 * Why a drag that reached its terminal wrote nothing after all.
 *
 * The duplicate forest's own failure vocabulary, plus the two invariants a
 * gesture holds that a forest cannot see: it must land in the DOCUMENT and on
 * the PAGE it was started on. `illegal-destination` is the placement check the
 * engine deliberately leaves to whoever chose the destination — see
 * `DuplicateRootPlacement.parentId`.
 */
export type DragFailureReason =
  | DuplicateForestFailure['kind']
  | 'graph-changed'
  | 'page-changed'
  | 'illegal-destination';

/**
 * What a release means, said by the gesture rather than measured a second time
 * by whoever armed it.
 *
 * TWO INDEPENDENT FACTS. `kind` says what the gesture did to the DOCUMENT;
 * `travelled` says whether the pointer ever crossed the drag threshold. They
 * are genuinely independent, and mistaking one for the other is a bug with a
 * blind spot exactly one threshold wide: a pointer nudged less than
 * `MIN_DRAG_THRESHOLD` still MOVES the element (there is no dead zone in the
 * translation), so a sub-threshold release both writes a Move and remains, for
 * the purposes of the selection, a click. The threshold is in WORLD units, so
 * that band is a whole screen pixel at 100% zoom and twenty of them at 2000%.
 *
 * `click` and `no-change` therefore both mean "wrote nothing" and are told
 * apart by travel alone: `click` never travelled and still owes the selection
 * whatever a press on that point would have picked, while `no-change` is a real
 * drag that happened to land where it started — re-deciding the selection under
 * a pointer the user dragged out and back is not what the user asked for.
 * `committed` can be either, which is why it carries the fact explicitly.
 *
 * Read the settlement question through {@link releasedAsClick} rather than
 * matching on this union at a call site.
 */
export type NodeDragOutcome =
  | { readonly kind: 'click' }
  | { readonly kind: 'no-change' }
  | {
      readonly kind: 'committed';
      readonly operation: DragMode;
      readonly rootIds: readonly string[];
      /** Whether the pointer ever crossed `MIN_DRAG_THRESHOLD`. */
      readonly travelled: boolean;
    }
  | { readonly kind: 'cancelled'; readonly reason: DragCancelCause }
  | { readonly kind: 'failed'; readonly reason: DragFailureReason };

/**
 * Whether this release still owes the selection what a plain click would have
 * picked — the deferred selection-box click, the guarded double-click entry,
 * and the hover refresh that follows either.
 *
 * It is exactly "the pointer never travelled, and the stream was not
 * abandoned", which is the rule the handler used to state for itself by reading
 * a threshold flag off the gesture moments before the terminal erased it. An
 * abandoned stream settles nothing however short it was; a failure settles
 * nothing because the release did not complete.
 */
export function releasedAsClick(outcome: NodeDragOutcome): boolean {
  switch (outcome.kind) {
    case 'click':
      return true;
    case 'committed':
      return !outcome.travelled;
    case 'no-change':
    case 'cancelled':
    case 'failed':
      return false;
  }
}

/**
 * One complete reading of the gesture's inputs.
 *
 * Full rather than incremental on purpose: a sample says where the pointer is
 * AND what is held, so the session never has to remember which of the two the
 * last event happened to carry. That is what makes a modifier change a sample
 * at the unchanged position instead of a second code path.
 */
export interface DragSample {
  readonly pointerWorld: Point;
  /** What the held keys MEAN — see `normalizeCanvasModifiers`. */
  readonly modifiers: CanvasModifiers;
}

/**
 * What the gesture is carrying, this frame.
 *
 * The two variants differ only in WHAT the carried roots are: ids already in
 * the document, or the result roots of a forest that is still a projection.
 * Everything downstream — the anchor, the axis lock, the snap, the dwell, the
 * reorder, the placement — reads `rootIds` and never asks which it got.
 */
export type DragSubject =
  | { readonly mode: 'Move'; readonly rootIds: readonly string[] }
  | {
      readonly mode: 'Duplicate';
      readonly forest: PreparedDuplicateForest;
      readonly rootIds: readonly string[];
    };

export interface CanvasNodeDragSession {
  /** Feed one complete reading of the gesture's inputs. */
  sample(sample: DragSample): void;
  /**
   * End the gesture by LANDING it. One-shot: the plan, the mode and the history
   * label are frozen synchronously, and every later call returns this same
   * promise.
   *
   * Takes nothing. What the gesture lands is the last {@link sample} it was
   * given, so a caller with a fresher reading feeds it through `sample` first
   * — one way in for the gesture's inputs rather than two. Nor does it ask WHY
   * the release happened: pointer-up and Escape land the visible move
   * identically (`SelectionHandler.onEscape` routes Escape through
   * `onPointerUp`), and abandoning a gesture is {@link cancel}, which is a
   * different method precisely because it is a different act.
   */
  finish(): Promise<NodeDragOutcome>;
  /** End the gesture by ABANDONING it — no graph write, everything released. */
  cancel(cause: DragCancelCause): void;
}

/** Nothing is placed while the forest is only being previewed. */
const NO_PLACEMENT: DuplicateForestPlacement = new Map();

/** A Duplicate disqualifies no snap target — see the snap block in `applySample`. */
const NO_SNAP_EXCLUSIONS: readonly string[] = [];

/**
 * Intended reorder position for the primary node within an auto-layout parent,
 * recorded during the gesture and replayed on commit. We store the target
 * sibling order (ids) so the commit reapplies it with one `reorderChildren`.
 */
interface ReorderIntent {
  parentId: string;
  order: readonly string[];
}

/**
 * The copies, prepared once and kept for the whole gesture.
 *
 * PREPARED ONCE is a correctness property, not a saving. The result ids are
 * what the user sees selected, what the presence frame overrides, and what the
 * terminal writes; re-preparing on an Option toggle would silently replace all
 * three, so a copy the user had already positioned would be swapped for a
 * different node with the same shape. The overlay is a SECOND owner capability
 * so that releasing Option can drop the duplicate frame's ghosts and claims
 * without touching the Move claims the session holds on its own.
 */
interface DuplicateFrame {
  readonly forest: PreparedDuplicateForest;
  /**
   * The projection's identity. A capability is INVALIDATED by its own `clear`,
   * so releasing Option retires the one in hand and re-pressing it takes a
   * fresh capability over the same owner — same projection, same ghosts, and
   * still nothing of the session's own Move claims.
   */
  readonly owner: OverlayOwner;
  overlay: OwnedLocalScene;
  /** Source root id → the id of its copy, for the roots the forest kept. */
  readonly resultBySource: ReadonlyMap<string, string>;
  /** The result roots, in the forest's own order. */
  readonly rootIds: readonly string[];
  /**
   * The copy the gesture LEADS with. Normally the primary's own copy; when the
   * primary normalized away because an ancestor of it was selected too, the
   * first result root instead — the copy the pointer is inside either way.
   */
  readonly primaryResultId: string;
  /**
   * Where the forest itself puts each result root when nobody places it.
   *
   * Read back from the overlay after the first projection rather than guessed
   * from the source, because they differ: a ComponentSet VARIANT duplicates
   * into an INSTANCE that is a sibling of the set, not a second child of it.
   */
  readonly defaultParentByResult: Map<string, string | null>;
}

/**
 * The gesture's mutable half.
 *
 * `null` when the press resolved to a node that is not in the scene — the
 * gesture still exists (it owns key subscriptions) but has nothing to carry,
 * and every act below is inert.
 *
 * THE ANCHOR FIELDS ARE WRITTEN ONCE. `nodeStartWorld*` and `cursorStartWorld`
 * are captured at `begin` and never rewritten, which is the whole of why a mode
 * switch cannot move anything: both modes subtract the same press position from
 * the same pointer position. The pre-Task-6 Alt path rebuilt this record when
 * the threshold-cross swapped the dragged node for its copy, which re-anchored
 * the drag at the crossing point and left every copy trailing the pointer by
 * however far it had travelled before the threshold.
 */
interface DragActive {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  /** The session's own projection — the Move claims, never the copies. */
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
  /**
   * Preview parent for the primary CARRIED element. `null` = root. Mirrors the
   * LocalScene reparent target (or the node's committed parent when no
   * reparent is in flight). Drives the dwell state machine.
   */
  previewParentId: string | null;
  /** The primary node's committed parent at pointerdown (reparent baseline). */
  originalParentId: string | null;
  /** Last reorder intent recorded inside an auto-layout parent, if any. */
  reorderIntent: ReorderIntent | null;
  /**
   * Reflowed flow positions (LOCAL/parent-relative) of the DISPLACED siblings
   * during an auto-layout reorder drag — every participating child of the
   * reorder parent EXCEPT the dragged node, at its slot in the merged order.
   * Published as presence overrides so the siblings shift to open a gap under
   * the cursor (the insertion preview). Empty when not reordering.
   */
  siblingReflow: Map<string, Point>;
  /** Pointer world position at pointerdown — the axis-lock delta origin. */
  cursorStartWorld: Point;
}

class CanvasNodeDrag implements CanvasNodeDragSession {
  private readonly context: SharedEngineContext;
  private readonly dropHighlight: DropHighlight;
  private readonly dwell: FrameEnterDwell;
  private readonly multiSelect = new MultiSelectDrag();
  private readonly snap: DragSnapHelper;
  private readonly cursor = new DragTracker();
  /** The document and page this gesture is allowed to land in. */
  private readonly beginGraph: SceneGraphLike;
  private readonly beginPageId: string;
  private active: DragActive | null = null;
  /** The copies, once anything has asked for them. Prepared at most once. */
  private duplicate: DuplicateFrame | null = null;
  /** Whether Duplicate is the mode currently on screen. */
  private duplicateVisible = false;
  /** Raised once a Duplicate has actually landed, so the release keeps it selected. */
  private duplicateCommitted = false;
  /** The selection this session has asserted, so it never asserts it twice. */
  private appliedSelectionKey = '';
  /**
   * Raised the instant a terminal is taken, and BEFORE the terminal's own
   * synchronous work runs — that work publishes presence, and a subscriber that
   * fed a sample back in would be sampling a gesture already being written.
   */
  private ended = false;
  private terminal: Promise<NodeDragOutcome> | null = null;

  constructor(context: SharedEngineContext, origin: NodeDragOrigin) {
    this.context = context;
    this.dropHighlight = new DropHighlight(context);
    this.snap = new DragSnapHelper(context);
    this.beginGraph = context.state.getGraph();
    this.beginPageId = context.state.getActivePageId();
    this.dwell = new FrameEnterDwell(FRAME_ENTER_DELAY, (frameId) => {
      // Dwell fired — preview the carried element inside `frameId` via
      // LocalScene. No graph mutation: the renderer's merged view places the
      // node under the claimed parent, the real reparent waits for the terminal
      // commit.
      if (!this.active) return;
      this.setPreviewParent(frameId);
      // Reposition under the new preview parent and re-publish presence so the
      // override x/y is local to the frame the node now previews inside.
      this.publishPreview();
      this.dropHighlight.set(frameId);
    });

    this.beginDrag(origin);
  }

  sample(sample: DragSample): void {
    if (this.ended) return;
    if (!this.active) return;

    const info = this.cursor.update(sample.pointerWorld);
    if (!info) return;

    // THE MODE IS A PROPERTY OF THE SAMPLE. Held Option means Duplicate — but
    // only once the gesture is a drag at all, so an Option CLICK still leaves
    // nothing behind.
    const wanted: DragMode =
      sample.modifiers.duplicate && info.pastThreshold ? 'Duplicate' : 'Move';
    // A switch applies and publishes this very sample itself — and a failed
    // preparation ends the gesture outright rather than continuing in a mode it
    // cannot draw, which is the other way this returns true.
    if (this.switchMode(wanted, sample)) return;

    if (this.applySample(sample)) this.publishPreview();
  }

  finish(): Promise<NodeDragOutcome> {
    if (this.terminal !== null) return this.terminal;
    // Taken BEFORE `settle` runs, and `settle` freezes its plan before its own
    // first `await`: from here on the gesture is settled, and a sample or a
    // cancel arriving late finds a terminal already taken and is ignored.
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
    this.release();
  }

  /**
   * End the gesture because something it depends on stopped being true.
   *
   * Distinct from {@link cancel}: nobody abandoned this gesture, it simply
   * cannot be honoured. It writes nothing for the same reason a cancellation
   * does — a duplicate forest is all-or-nothing, so half of one is not an
   * option — and the release puts the source selection back.
   */
  private abort(reason: DragFailureReason): void {
    if (this.ended) return;
    this.ended = true;
    this.terminal = Promise.resolve<NodeDragOutcome>({
      kind: 'failed',
      reason,
    });
    this.dwell.cancel();
    this.release();
  }

  /**
   * The terminal act, from the frozen plan.
   *
   * Everything it reads is captured synchronously above the first `await`; what
   * follows is the single labeled atomic and the unconditional release.
   */
  private async settle(): Promise<NodeDragOutcome> {
    const active = this.active;
    if (!active) {
      // Nothing was ever carried — a press on a node that is not in the scene.
      // It selects like any other press and writes nothing.
      this.release();
      return { kind: 'click' };
    }

    const state = this.context.state;

    // If a dwell is still counting when the pointer lifts, fire it so releasing
    // the mouse inside a frame still absorbs into it.
    const flushedFrame = this.dwell.flush();
    if (flushedFrame !== null) {
      this.setPreviewParent(flushedFrame);
      this.publishPreview();
    }
    // Nothing may run on a timer past this line: the plan below is the answer,
    // and a dwell firing into it would be a second one.
    this.dwell.cancel();

    const effectiveGraph = this.effectiveGraph();
    const plan = this.buildPlan(active, {
      terminal: true,
      graph: effectiveGraph,
    });
    const nodeId = active.nodeId;
    const reparented = plan.primaryParentId !== active.originalParentId;

    // ZERO-DISTANCE GUARD: a pure click (or a drag returned to its start) must
    // NOT commit. The session is armed on the press for ANY grabbed node — and,
    // from the selection box, for a press over no element at all — so a plain
    // click reaches here with world targets equal to the nodes' committed
    // positions. Writing that unchanged transform is a CRDT no-op that still
    // re-serializes the node — so render-core re-bakes its tiles on EVERY click
    // (expensive on text/gradient tiles) — AND pushes a spurious 'Move' entry
    // onto the undo stack, dirtying the document. Commit ONLY when the gesture
    // actually changed something: a reparent, an auto-layout reorder, or a
    // position that differs from the committed one. (When reparented, the
    // targets are measured against a NEW parent, so the position compare is
    // meaningful only for the same-parent case — which is exactly the
    // zero-distance click this guards against.)
    //
    // It reads the same way for a Duplicate: the targets are the COPIES' and
    // the comparison lands on the ghosts, which sit exactly where their sources
    // do until the pointer carries them, so a copy set down on top of its
    // original writes nothing either.
    const moved = [...plan.worldTargets].some(([id, target]) => {
      const node = effectiveGraph.getNode(id);
      const transform = node?.components.transform;
      if (!transform) return true; // node gone — let the commit path handle it
      const offset = getParentWorldOffset(effectiveGraph, node.parentId);
      return (
        target.x !== transform.x + offset.x ||
        target.y !== transform.y + offset.y
      );
    });
    // Read while the tracker still exists — `release()` ends it. It is reported
    // on EVERY completed outcome, not only on the ones that wrote nothing: the
    // translation has no dead zone, so a nudge shorter than the threshold moves
    // the element and commits, while remaining a click as far as the selection
    // is concerned.
    const travelled = this.cursor.hasCrossedThreshold;

    if (!reparented && !plan.reorder && !moved) {
      // Pure click / no-op gesture: release the lock + clear overlays (presence,
      // guides, cursor) WITHOUT a commit. The scene + undo stack are left
      // untouched. What the click SELECTS is not decided here and never was —
      // a grab that came through the canvas hit-test already selected its node
      // at the press, and one that came through the selection box leaves the
      // answer to `SelectionHandler`, which settles it from the outcome below.
      state.tryReleaseLock(nodeId);
      this.release();
      return travelled ? { kind: 'no-change' } : { kind: 'click' };
    }

    // PREFLIGHT, before the atomic rather than inside it: a gesture that cannot
    // be honoured must leave no history entry at all, not an empty one.
    const invariant = this.preflight(plan, effectiveGraph);
    if (invariant !== null) {
      state.tryReleaseLock(nodeId);
      this.release();
      return { kind: 'failed', reason: invariant };
    }

    const rootIds = this.carriedRootIds();
    const frame = plan.mode === 'Duplicate' ? this.duplicate : null;
    // A holder rather than a `let`: the assignment happens inside a callback,
    // which is exactly the shape TypeScript narrows away.
    const forestResult: { failure: DuplicateForestFailure | null } = {
      failure: null,
    };
    try {
      // The `finalize` REPLACES the primitive's default override write with the
      // reparent-aware body below (world-position-preserving `moveNode` + local
      // transform writes + reorder + prune), run inside the primitive's single
      // atomic. await ensures the commit lands before maybeAbsorbAfterPlace
      // reads the updated graph — prevents post-gesture flicker.
      await active.gesture.commit(plan.mode, (graph) => {
        applyDragPlacementPlan(graph, {
          plan,
          state,
          nodeId,
          originalParentId: active.originalParentId,
          materializeDuplicates: frame
            ? (target) => {
                const result = frame.forest.materialize(
                  target,
                  plan.rootPlacements,
                );
                forestResult.failure = result.ok ? null : result.error;
                return result.ok;
              }
            : null,
        });
      });
      if (plan.mode === 'Duplicate' && forestResult.failure === null) {
        this.duplicateCommitted = true;
      }
    } finally {
      state.tryReleaseLock(nodeId);
      this.release();
    }
    const failure = forestResult.failure;
    if (failure !== null) return { kind: 'failed', reason: failure.kind };
    return { kind: 'committed', operation: plan.mode, rootIds, travelled };
  }

  /**
   * Prove the gesture may still land, before any of it does.
   *
   * Three questions the plan cannot answer for itself. Whether this is still
   * the same DOCUMENT and the same PAGE the press happened on — a gesture that
   * outlived either would write into a document nobody is looking at. And, for
   * a Duplicate, whether the sources are still there and whether every
   * destination the plan names will actually accept the copy it is about to be
   * handed: the engine writes the parent link it is given, and
   * `SceneGraph.addNode` does not check placement rules, so nothing between
   * here and the document catches an illegal one.
   *
   * The `canAcceptChild` question is asked with the projected COPY as the
   * child, against the EFFECTIVE scene rather than the canonical one — the copy
   * is a ghost, so the canonical graph would report it as having no descendants
   * and the relational validators (instance-cycle prevention above all) would
   * pass a check they had not actually made.
   */
  private preflight(
    plan: DragPlacementPlan,
    effectiveGraph: SceneGraphLike,
  ): DragFailureReason | null {
    const state = this.context.state;
    const graph = state.getGraph();
    if (graph !== this.beginGraph) return 'graph-changed';
    if (state.getActivePageId() !== this.beginPageId) return 'page-changed';
    if (plan.mode !== 'Duplicate') return null;

    const frame = this.duplicate;
    if (!frame) return 'invalid-root-set';
    for (const { sourceId } of frame.forest.roots) {
      if (!graph.getNode(sourceId)) return 'missing-source';
    }
    for (const [resultId, placement] of plan.rootPlacements) {
      // The page root accepts anything the document allows at all, and the
      // engine's own `rootOnly` rule is a child-side fact `canAcceptChild`
      // checks only against a concrete parent.
      if (placement.parentId === null) continue;
      const parent = graph.getNode(placement.parentId);
      if (!parent) return 'stale-source';
      const child = frame.overlay.getEffectiveNode(resultId);
      if (!child) return 'stale-source';
      if (!canAcceptChildInGraph(effectiveGraph, parent, child)) {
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

  /** The roots this gesture carries — the copies, else the dragged set. */
  private carriedRootIds(): readonly string[] {
    return this.subject().rootIds;
  }

  /** The element the gesture LEADS with — the one whose reparent is previewed. */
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
   * Move the gesture between its two modes, and say whether it moved.
   *
   * NOTHING GEOMETRIC HAPPENS HERE. No hit test, no `beginDrag`, no re-anchor:
   * the frozen press stays the press. What changes is only WHICH ids the
   * gesture carries, which projection draws them, and which of the two the
   * selection names — and then the very sample that asked for the switch is
   * applied through the ordinary path, so the target, the snap, the drop target
   * and the reorder are all recomputed for the newly carried element from
   * inputs that did not move.
   *
   * Returns true when it took the sample, which is also how a REFUSED switch
   * reports itself: a forest that could not be prepared ends the gesture rather
   * than leaving it in a mode it cannot draw.
   */
  private switchMode(next: DragMode, sample: DragSample): boolean {
    const active = this.active;
    if (!active) return false;
    const current: DragMode = this.duplicateVisible ? 'Duplicate' : 'Move';
    if (next === current) return false;

    if (next === 'Duplicate') {
      const frame = this.ensureDuplicateFrame(active);
      if (!frame) return true;
      if (!this.projectDuplicate(frame)) return true;
      this.duplicateVisible = true;
    } else {
      // Only the duplicate frame's own ghosts and claims go; the session's
      // Move claims live on a different owner and were never touched.
      this.duplicate?.overlay.clear();
      this.duplicateVisible = false;
    }

    this.restartPresenceFrame(active);
    // Re-state the structural claim on whatever is carried NOW. The preview
    // parent itself is unchanged — it was decided by the pointer, which has not
    // moved — so this puts the same claim on a different id.
    this.setPreviewParent(active.previewParentId);
    if (this.applySample(sample)) this.publishPreview();
    return true;
  }

  /**
   * The copies, prepared on demand and then never again.
   *
   * Preparation touches nothing and is deliberately LATE — a drag that never
   * holds Option never pays for it, and one that holds Option from the press
   * still pays only once the pointer has made a drag of it.
   */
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
      overlay: this.context.localScene.forOwner(owner),
      resultBySource,
      rootIds,
      primaryResultId: resultBySource.get(active.nodeId) ?? rootIds[0]!,
      defaultParentByResult: new Map(),
    };
    this.duplicate = frame;
    return frame;
  }

  /**
   * Draw the copies, with NO placement of their own.
   *
   * The forest's own answer for where each copy belongs is the right one for a
   * preview — the copy starts life exactly on top of its source, and what
   * carries it away is the presence override, the same one that carries a Move.
   * Placing them here as well would be a second statement of the same
   * arithmetic, running once per Option press instead of once per gesture.
   */
  private projectDuplicate(frame: DuplicateFrame): boolean {
    // The capability in hand may have been retired by the last Option release.
    frame.overlay = this.context.localScene.forOwner(frame.owner);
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
   * Start the presence frame over, on the ids the gesture carries NOW.
   *
   * A live-edit session accumulates its overrides by id and has no way to drop
   * one, so a frame that had carried the copies would keep publishing them
   * after Option was released. Re-arming is what the pre-Task-6 threshold cross
   * did too, minus the re-anchor: the presence session is a frame, not the
   * gesture.
   */
  private restartPresenceFrame(active: DragActive): void {
    // Releasing a live-edit session clears — and so RETIRES — the overlay
    // capability it was handed, so the next frame takes a fresh one over the
    // same owner.
    active.gesture.cancel();
    active.overlay = this.context.localScene.forOwner(active.owner);
    active.gesture = this.newGestureSession(active.overlay);
    active.gesture.begin(this.carriedRootIds());
  }

  private newGestureSession(overlay: OwnedLocalScene): NodeLiveEditSession {
    // `overlay: 'presence'` forces the presence backend (drag overrides carry
    // WORLD coords the presence render path converts) AND is what makes
    // `begin(nodeIds)` seed the in-flight frame, so a handle/label observer
    // sees the gesture before the first sample.
    return new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'drag',
    });
  }

  /**
   * Compute the drag target for this sample, apply axis-lock + snapping, and
   * run the dwell / reorder state machine. Everything it decides lands in
   * `active`, from which {@link buildPlan} reads.
   *
   * Returns whether there is anything to preview: a carried element that has
   * left the scene mid-gesture leaves the last published frame standing rather
   * than republishing the rest of the selection around a hole.
   */
  private applySample(sample: DragSample): boolean {
    const active = this.active;
    if (!active) return false;

    const { nodeStartWorldX, nodeStartWorldY, cursorStartWorld } = active;
    const carriedId = this.carriedPrimaryId();
    const worldPoint = sample.pointerWorld;
    let dx = worldPoint.x - cursorStartWorld.x;
    let dy = worldPoint.y - cursorStartWorld.y;

    // Axis-lock: constrain to the dominant axis. The dominated delta collapses
    // to zero so the node moves on a single axis.
    if (sample.modifiers.axisLock) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }

    let targetWorldX = nodeStartWorldX + dx;
    let targetWorldY = nodeStartWorldY + dy;

    // The axis-locked pointer position — feeds snap + reorder so their deltas
    // honor the lock too (not the raw cursor).
    const lockedCursor: Point = {
      x: cursorStartWorld.x + dx,
      y: cursorStartWorld.y + dy,
    };

    const graph = this.context.state.getGraph();
    const effectiveGraph = this.effectiveGraph();
    const node = effectiveGraph.getNode(carriedId);
    if (!node) return false;

    // SNAP, in both modes and by the same call. Option says what is carried; it
    // does not say the gesture is off the grid — that is physical Control, and
    // it is the one thing `snapBypass` means.
    //
    // The bounds are measured from the SOURCES either way: a copy sits exactly
    // where a Move of its source would have put it, so measuring the copies
    // would be a second derivation of one answer. The source ids are also what
    // ANCHORS the target search in both modes, for the harder reason that a
    // copy is a preview ghost the committed graph cannot resolve at all —
    // asking it to walk a ghost's siblings returns nothing.
    //
    // WHAT THE TWO MODES DISAGREE ABOUT IS THE EXCLUDE SET, and only that. A
    // Move cannot land on the node it is dragging out of, so it excludes what
    // it carries. A Duplicate carries copies while the sources stand still, so
    // it excludes NOTHING and the originals become ordinary targets — which is
    // what makes "Option-drag a card, then butt the copy against it" snap, the
    // way an evenly spaced row actually gets built. Nothing else can leak in
    // through the empty set: the ghosts have no entry here, so a copy can snap
    // to any source but never to another copy.
    if (!sample.modifiers.snapBypass) {
      const combinedBounds = this.multiSelect.computeCombinedBounds(
        { x: nodeStartWorldX, y: nodeStartWorldY },
        lockedCursor,
        effectiveGraph,
      );
      const anchorIds = this.multiSelect.getAllDraggedIds();
      const snapDelta = this.snap.computeSnap(
        combinedBounds,
        anchorIds,
        graph,
        this.duplicateVisible ? NO_SNAP_EXCLUSIONS : anchorIds,
      );
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
    } else {
      this.snap.clearGuides();
    }

    active.lastTargetX = targetWorldX;
    active.lastTargetY = targetWorldY;

    // Within the current Auto Layout parent, dragging is an order edit. Once
    // the dragged box leaves that parent, it rejoins the ordinary reparent
    // state machine so an Auto Layout child can escape or enter another frame.
    // A copy stays in its source's flow: it is reordered, never carried out.
    const parentNode = node.parentId
      ? effectiveGraph.getNode(node.parentId)
      : null;
    const parentLayout = parentNode?.components.children?.flexLayout;
    const isFlowChild = isCurrentFlexFlowChild(node);
    const transform = node.components.transform;
    const draggedBounds: Bounds = {
      x: targetWorldX,
      y: targetWorldY,
      width: transform.width,
      height: transform.height,
    };
    let candidateParentId: string | null | undefined;
    if (parentLayout && isFlowChild) {
      candidateParentId = this.duplicateVisible
        ? node.parentId
        : this.findDropTarget(draggedBounds, active.excludeIds);
      if (candidateParentId === node.parentId) {
        this.reorderInAutoLayout(
          carriedId,
          targetWorldX,
          targetWorldY,
          node.parentId!,
          parentLayout,
          graph,
        );
        return true;
      }
      const structureOverlay = this.structureOverlay();
      for (const id of active.reorderIntent?.order ?? this.carriedRootIds()) {
        structureOverlay.releaseReorder(id);
      }
      active.reorderIntent = null;
      active.siblingReflow.clear();
    }
    candidateParentId ??= this.findDropTarget(
      draggedBounds,
      active.excludeIds,
    );

    // Dwell state machine — three cases, keyed on the relationship between the
    // pointer's candidate frame and the current PREVIEW parent.
    const current = active.previewParentId;
    if (candidateParentId === null && current !== null) {
      // Leaving the current frame to empty canvas — immediate reparent preview
      // back to root. Entering takes dwell, leaving is instant (original UX).
      this.dwell.cancel();
      this.setPreviewParent(null);
      this.dropHighlight.set(null);
    } else if (candidateParentId !== null && candidateParentId !== current) {
      // Over a frame we're not currently previewing inside — start/restart its
      // dwell. `schedule` cancels any prior timer, so the pointer has to sit
      // still for FRAME_ENTER_DELAY ms before the callback flips the preview
      // parent. Quick pass-throughs never absorb.
      this.dwell.schedule(candidateParentId);
    } else {
      // Hovering within the current preview frame (or idling at root) — no new
      // candidate. Kill any leftover timer.
      this.dwell.cancel();
    }
    return true;
  }

  /**
   * The whole answer for the state the last sample left behind.
   *
   * Built afresh for every publish and once more for the terminal, because a
   * plan is a value: holding one and patching it would put the gesture back in
   * the business of keeping two derivations in step.
   */
  private buildPlan(
    active: DragActive,
    { terminal, graph }: { terminal: boolean; graph: SceneGraphLike },
  ): DragPlacementPlan {
    const subject = this.subject();
    const worldTargets = new Map<string, Point>();

    // Emit a WORLD target, skipping a node that has vanished from the scene.
    const setTarget = (id: string, x: number, y: number): void => {
      if (!graph.getNode(id)) return;
      worldTargets.set(id, { x, y });
    };

    // Every carried root tracks the primary's world delta (they never reparent
    // on their own). The primary itself is emitted from the target the sample
    // computed, verbatim, rather than reconstructed from a delta — the two are
    // the same number in exact arithmetic and not always in floating point.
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

    // Displaced-sibling reflow during an auto-layout reorder drag: resolved flow
    // positions are LOCAL to the reorder parent, so lift them to WORLD (+ parent
    // offset) to match the override contract. They never overwrite the dragged
    // node (excluded when built).
    for (const [id, position] of active.siblingReflow) {
      const node = graph.getNode(id);
      if (!node) continue;
      const offset = getParentWorldOffset(graph, node.parentId);
      setTarget(id, position.x + offset.x, position.y + offset.y);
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
      active,
      worldTargets,
      reorder,
    );

    return buildDragPlacementPlan({
      mode: subject.mode,
      worldTargets,
      rootPlacements,
      primaryParentId: active.previewParentId,
      reorder,
      siblingReflow: active.siblingReflow,
      absorptions: terminal ? this.prepareAbsorptions(rootPlacements) : [],
      carriedRootIds: subject.rootIds,
    });
  }

  /**
   * Where each duplicate copy lands, in the local space of the parent it lands
   * under.
   *
   * Empty for a plain Move: a Move places no root, it writes the world targets
   * above through the commit's own world→local conversion.
   *
   * The LEADING copy is the only one whose parent the gesture chooses — it is
   * the one the pointer is inside, and the only one the dwell resolved a frame
   * for. Every other copy keeps the parent the forest measured, which is why
   * that parent is read back from the projection rather than assumed to be the
   * source's: duplicating a ComponentSet VARIANT produces an INSTANCE that is a
   * sibling of the set, not a second child of it.
   */
  private duplicateRootPlacements(
    graph: SceneGraphLike,
    active: DragActive,
    worldTargets: ReadonlyMap<string, Point>,
    reorder: DragReorderPlacement | null,
  ): ReadonlyMap<string, DuplicateRootPlacement> {
    const placements = new Map<string, DuplicateRootPlacement>();
    const frame = this.duplicateVisible ? this.duplicate : null;
    if (!frame) return placements;
    const primaryIndex = reorder?.order.indexOf(frame.primaryResultId);
    const reparented = active.previewParentId !== active.originalParentId;
    for (const resultId of frame.rootIds) {
      const target = worldTargets.get(resultId);
      if (!target) continue;
      const isPrimary = resultId === frame.primaryResultId;
      const parentId =
        isPrimary && reparented
          ? active.previewParentId
          : (frame.defaultParentByResult.get(resultId) ?? null);
      const offset = getParentWorldOffset(graph, parentId);
      placements.set(resultId, {
        parentId,
        transform: { x: target.x - offset.x, y: target.y - offset.y },
        ...(isPrimary && primaryIndex !== undefined && primaryIndex >= 0
          ? { index: primaryIndex }
          : {}),
      });
    }
    return placements;
  }

  /**
   * Sibling absorptions the terminal applies inside the same atomic.
   *
   * Only duplicate roots need them prepared up front: a materialized node is
   * not readable through the transaction shadow, so the plan is captured from
   * the final merged preview instead. A plain Move absorbs through
   * `maybeAbsorbAfterPlace` against the graph it has just written.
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
    const terminalGraph = this.effectiveGraph(rootTransforms);
    const unavailableChildIds = new Set([
      ...frame.rootIds,
      ...this.active!.sourceRootIds,
    ]);
    const absorptions: PreparedSiblingReparent[] = [];
    for (const resultId of frame.rootIds) {
      const prepared = prepareSiblingAbsorption(terminalGraph, resultId);
      if (!prepared) continue;
      const children = prepared.children.filter(({ id }) => {
        if (unavailableChildIds.has(id)) return false;
        unavailableChildIds.add(id);
        return true;
      });
      if (children.length > 0) absorptions.push({ ...prepared, children });
    }
    return absorptions;
  }

  /**
   * Preview the plan on the gesture. Each `preview` merges into the primitive's
   * accumulator and re-publishes the whole presence frame (kind `'drag'`) — the
   * drag's node set is stable within one mode frame, so the accumulator lands
   * on exactly the carried + displaced ids.
   *
   * A drag override carries the FULL transform component (see
   * {@link NodeComponentOverride}): the node's committed width/height/rotation
   * (unchanged by a translation) plus the plan's WORLD x/y.
   */
  private publishPreview(): void {
    const active = this.active;
    if (!active) return;
    const graph = this.effectiveGraph();
    const plan = this.buildPlan(active, { terminal: false, graph });
    this.applySelection(plan.selection);
    for (const [id, target] of plan.worldTargets) {
      const node = graph.getNode(id);
      if (!node) continue;
      const patch: NodeComponentOverride = {
        transform: { ...node.components.transform, x: target.x, y: target.y },
      };
      active.gesture.preview({ kind: 'node', id, patch });
    }
  }

  /**
   * Assert what the visible plan says is selected — once per change, never per
   * sample. A Move drag's selection is already what its plan says, so a gesture
   * that never sees Option never writes a selection at all.
   */
  private applySelection(selection: readonly SceneTarget[]): void {
    const key = selection.map(sceneTargetKey).join('\0');
    if (key === this.appliedSelectionKey) return;
    this.appliedSelectionKey = key;
    this.context.state.select(selection);
  }

  /**
   * Put the sources back, for a gesture that ends without landing its copies.
   *
   * A no-op unless the session actually moved the selection — which it only
   * does for a Duplicate — so a cancelled Move leaves the selection exactly as
   * it found it, without a write to say so.
   */
  private restoreSourceSelection(): void {
    const active = this.active;
    if (!active) return;
    if (this.duplicateCommitted) return;
    // Filtered against the document the gesture STARTED on, not against
    // whatever `getGraph()` answers now. Those differ in exactly the case that
    // makes this matter: a gesture abandoned BECAUSE the document was swapped
    // under it. The sources are still there, in the document the user is still
    // looking at, and reading the new one would find none of them and clear the
    // selection — punishing the user for a swap the gesture already refused to
    // write into.
    this.applySelection(
      nodeSceneTargets(
        this.multiSelect
          .getAllDraggedIds()
          .filter((id) => this.beginGraph.getNode(id)),
      ),
    );
  }

  private findDropTarget(
    draggedBounds: Bounds,
    excludeIds: Set<string>,
  ): string | null {
    const graph = this.context.state.getGraph();
    const { isEscapeLocked } = this.context.state.getLocks();
    // The SOURCE is what the destination is asked about, in both modes. A copy
    // is not in the graph, so a container asked about it would find no child to
    // run `canAcceptChild` against and would accept anything — which is how a
    // section's copy used to be offered a plain frame it may never live in. The
    // copy is the same kind of thing as its source, so the source answers for it.
    return findDropTargetContainer(
      graph,
      draggedBounds,
      excludeIds,
      DROP_OVERLAP_THRESHOLD,
      isEscapeLocked,
      this.active?.nodeId,
    );
  }

  /**
   * Reorder the carried element within its auto-layout parent via the owned
   * overlay. Computes the insertion index by visual line and sibling midpoint,
   * then writes a fractional index between the neighbours at that slot so the
   * renderer's merged child sort places the node there. Records the intended
   * full sibling order for the commit.
   */
  private reorderInAutoLayout(
    nodeId: string,
    worldX: number,
    worldY: number,
    parentId: string,
    layout: FlexLayout,
    graph: SceneGraphLike,
  ): void {
    const parent = graph.getNode(parentId);
    if (!parent || !hasComponent(parent, 'children')) return;

    const entries = this.context.localScene.getEffectiveChildEntries(parentId);
    const siblings = entries.map((entry) => entry.id);
    const parentOffset = getParentWorldOffset(graph, parentId);

    // A duplicate forest's secondary roots keep their own prepared fractional
    // positions; only its primary is reordered. Ordinary multi-drag, by
    // contrast, is one contiguous preserved-order run.
    const selected = new Set(
      this.duplicateVisible ? [nodeId] : this.carriedRootIds(),
    );
    const flowIds = siblings.filter((id) => {
      const sibling = this.context.localScene.getEffectiveNode(id);
      return sibling ? isCurrentFlexFlowChild(sibling) : false;
    });
    const flowIdSet = new Set(flowIds);
    const draggedIds = flowIds.filter((id) => selected.has(id));
    const candidates = siblings
      .filter((id) => flowIdSet.has(id) && !selected.has(id))
      .flatMap((id) => {
        const sibling = this.context.localScene.getEffectiveNode(id);
        return sibling ? [{ id, ...sibling.components.transform }] : [];
      });
    const normalizedInsertAt = resolveAutoLayoutInsertionIndex(
      candidates,
      worldX - parentOffset.x,
      worldY - parentOffset.y,
      layout.direction,
      layout.wrap === true,
    );
    const flowOrder = candidates.map(({ id }) => id);
    flowOrder.splice(normalizedInsertAt, 0, ...draggedIds);
    let flowCursor = 0;
    // Excluded siblings are structural anchors. Replace only the slots that
    // were occupied by flow children, retaining every absolute/hidden sibling
    // at its existing structural position.
    const newOrder = siblings.map((id) =>
      flowIdSet.has(id) ? flowOrder[flowCursor++]! : id,
    );

    // Re-publish only when the structural order is already identical.
    if (newOrder.every((id, index) => siblings[index] === id)) {
      this.publishSiblingReflow(parentId, graph);
      return;
    }

    const indexOf = (id: string): string | null =>
      entries.find((entry) => entry.id === id)?.index ?? null;
    const structureOverlay = this.structureOverlay();
    // A fixed excluded slot can split the flow order into multiple structural
    // runs. Re-index every flow run between its excluded anchors so stationary
    // flow siblings may cross an anchor while that excluded child itself stays
    // in the same full-order slot. This makes merged preview and commit agree.
    for (let start = 0; start < newOrder.length; ) {
      if (!flowIdSet.has(newOrder[start]!)) {
        start++;
        continue;
      }
      let end = start + 1;
      while (end < newOrder.length && flowIdSet.has(newOrder[end]!)) end++;
      let prevIndex = start > 0 ? indexOf(newOrder[start - 1]!) : null;
      const nextIndex = end < newOrder.length ? indexOf(newOrder[end]!) : null;
      for (let index = start; index < end; index++) {
        const fractional = indexBetween(prevIndex, nextIndex);
        structureOverlay.reorder(newOrder[index]!, fractional);
        prevIndex = fractional;
      }
      start = end;
    }
    this.active!.reorderIntent = { parentId, order: newOrder };

    // Recompute the live sibling reflow against the now-updated merged order so
    // the displaced siblings shift to open a gap under the cursor.
    this.publishSiblingReflow(parentId, graph);
  }

  /**
   * Run the pure auto-layout pass over the frame's LocalScene-MERGED child order
   * (which already reflects the just-recorded reorder) and record each displaced
   * sibling's resolved flow position as a LOCAL (parent-relative) override.
   *
   * The DRAGGED node is intentionally excluded — it keeps its cursor-following
   * float target so it floats over the gap its target slot opens.
   *
   * Zero graph mutation: the merged order is read-only (LocalScene), the layout
   * pass is pure, and the result is published only as presence. The frame's own
   * size is NOT overridden mid-drag — a hug frame's gap still shows via the
   * sibling shift, and resizing the frame would require a graph write the
   * read-only-core model forbids.
   */
  private publishSiblingReflow(parentId: string, graph: SceneGraphLike): void {
    const active = this.active;
    if (!active) return;
    const frame = graph.getNode(parentId);
    if (!frame || !hasComponent(frame, 'children')) return;

    // Project the merged (reorder-aware) order through the one current solver.
    const mergedEntries =
      this.context.localScene.getEffectiveChildEntries(parentId);
    const authored = createRuntimeFlexState(
      frame,
      mergedEntries.map((entry) => entry.node),
      { surface: 'drag-preview', revision: 'crystal-flex-1' },
    );
    if (!authored) return;
    const canonical = canonicalizeFlexState(authored);
    if (
      canonical.diagnostics.length > 0 ||
      canonical.truncatedDiagnosticCount > 0
    ) {
      return;
    }
    const resolution = resolveFlexLayout(canonical.state);
    if (resolution.diagnostics.length > 0) return;

    const carried = new Set(this.carriedRootIds());
    const reflow = new Map<string, Point>();
    for (const [childId, result] of resolution.items) {
      // The carried nodes float under the cursor — never pin them to a flow slot.
      if (carried.has(childId)) continue;
      reflow.set(childId, { x: result.x, y: result.y });
    }
    active.siblingReflow = reflow;
  }

  private setPreviewParent(parentId: string | null): void {
    const active = this.active;
    if (!active) return;
    const structureOverlay = this.structureOverlay();
    const carriedId = this.carriedPrimaryId();
    if (parentId === active.originalParentId) {
      // Back to the committed parent — drop any reparent claim so the renderer
      // falls back to the real parent (for a copy, to the parent the forest
      // projected it under).
      structureOverlay.releaseReparent(carriedId);
    } else {
      // Reparent claim to a frame OR to root (null) — both supported by
      // LocalScene. Preview-only; the real moveNode waits for commit.
      //
      // The overlay is SHARED: the AI-preview consumer disables it on every
      // selection change as a soft-dismiss, and selecting-to-drag IS a selection
      // change — so by the time we get here the overlay is usually disabled and
      // our claim would be inert (every reader, incl. `getEffectiveParentId`, is
      // gated on `enabled`, so the body would render under the COMMITTED parent
      // with a preview-parent-local override → a constant frame-offset jump). As
      // the active gesture we own the overlay, so re-enable it for our claim.
      structureOverlay.reparent(carriedId, parentId);
    }
    active.previewParentId = parentId;
  }

  /**
   * Release everything the gesture holds. Idempotent, and the only way out —
   * both the terminal's `finally` and every cancellation land here.
   */
  private release(): void {
    // Put the sources back BEFORE the projection goes, so nothing is ever
    // selected that is neither in the document nor on screen.
    this.restoreSourceSelection();
    // Cancel the gesture FIRST — the primitive owns presence, so this nulls the
    // presence frame (and releases any of its own overrides). Idempotent after a
    // commit/cancel already ran on this gesture. The reparent + reorder claims
    // share the same owner capability, so the gesture terminal path also
    // releases this session's reparent and reorder claims.
    this.active?.gesture.cancel();
    this.duplicate?.overlay.clear();
    this.duplicate = null;
    this.duplicateVisible = false;
    this.dropHighlight.set(null);
    this.snap.clearGuides();
    this.multiSelect.clear();
    this.cursor.end();
    this.active = null;
  }

  /** Set up the carried state for the press this gesture was armed with. */
  private beginDrag(origin: NodeDragOrigin): void {
    const nodeId = origin.primaryId;
    const worldPoint = origin.anchorWorld;
    const graph = this.context.state.getGraph();
    const effectiveGraph = this.effectiveGraph();
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return;
    // A press normally lands on a committed node; it can land on another
    // owner's projection, which the cached world transform knows nothing about.
    const committed = graph.getNode(nodeId) !== undefined;
    const worldPos = committed
      ? this.context.worldTransformCache.get(graph, nodeId)
      : getWorldTransform(effectiveGraph, nodeId);
    const descendantIds = (committed ? graph : effectiveGraph)
      .getDescendants(nodeId)
      .map((descendant) => descendant.id);

    this.multiSelect.init(
      nodeId,
      worldPoint,
      this.context.state,
      effectiveGraph,
    );

    const owner = Symbol('node-drag');
    const overlay = this.context.localScene.forOwner(owner);
    const gesture = this.newGestureSession(overlay);
    gesture.begin(this.multiSelect.getAllDraggedIds());

    const parentId = node.parentId ?? null;
    this.active = {
      gesture,
      owner,
      overlay,
      nodeId,
      sourceRootIds: [...origin.rootIds],
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds: new Set([nodeId, ...descendantIds]),
      lastTargetX: worldPos.x,
      lastTargetY: worldPos.y,
      previewParentId: parentId,
      originalParentId: parentId,
      reorderIntent: null,
      siblingReflow: new Map(),
      cursorStartWorld: { x: worldPoint.x, y: worldPoint.y },
    };

    // Seeded with what a Move plan would say, so a gesture that never leaves
    // Move mode never asserts a selection at all.
    this.appliedSelectionKey = nodeSceneTargets(
      this.multiSelect.getAllDraggedIds(),
    )
      .map(sceneTargetKey)
      .join('\0');

    this.cursor.begin(worldPoint);
    this.dropHighlight.set(null);
  }

  /** Read adapter that mirrors owner-scoped nodes, parents, and child order. */
  private effectiveGraph(
    rootTransforms: ReadonlyMap<string, { x: number; y: number }> = new Map(),
  ): SceneGraphLike {
    return effectiveSceneGraph(
      this.context.state.getGraph(),
      this.context.localScene,
      rootTransforms,
    );
  }
}

/**
 * The whole terminal write, from the frozen plan — the ONE place the document
 * learns what the gesture did.
 */
function applyDragPlacementPlan(
  graph: SceneGraphLike,
  input: {
    readonly plan: DragPlacementPlan;
    readonly state: SharedEngineContext['state'];
    readonly nodeId: string;
    readonly originalParentId: string | null;
    /** Writes the copies, or `null` for a Move. Returns whether it succeeded. */
    readonly materializeDuplicates: ((graph: SceneGraphLike) => boolean) | null;
  },
): void {
  const { plan, state, nodeId, originalParentId } = input;
  const duplicating = plan.mode === 'Duplicate';
  const reparented = plan.primaryParentId !== originalParentId;

  // 1. Materialize the duplicate forest in its FINAL state. Newly added Yjs
  // nodes are not visible through SceneGraph's shadow until the outer atomic
  // closes, so their parent/transform/index must be authored on the detached
  // snapshots rather than patched after addNode. A refused forest writes
  // nothing at all — and stops the rest of the plan, which describes a document
  // the copies were supposed to be in.
  if (input.materializeDuplicates && !input.materializeDuplicates(graph)) {
    return;
  }
  // 2. Reparent the primary node if the preview moved it to a new parent. A
  //    Duplicate moves nothing: its source stayed where it was.
  if (!duplicating && reparented) {
    state.moveNode(nodeId, plan.primaryParentId);
  }
  // 3. Write final positions. The plan's targets are WORLD; convert to LOCAL
  //    relative to each node's now-committed parent. The primary was reparented
  //    in step 2, so every node's current `parentId` IS its final parent. Roots
  //    the plan PLACED are skipped — step 1 already authored their transform.
  for (const [id, target] of plan.worldTargets) {
    if (plan.rootPlacements.has(id)) continue;
    const node = graph.getNode(id);
    if (!node) continue;
    const offset = getParentWorldOffset(graph, node.parentId);
    state.updateComponent(id, 'transform', {
      x: target.x - offset.x,
      y: target.y - offset.y,
    });
  }
  // 4. Apply the recorded auto-layout reorder (if the parent still holds exactly
  //    the recorded sibling set — guards against a stale order).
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
  // 5. The primary node left `originalParentId` — prune it if it can't exist
  //    empty (a group), cascading up. Same commit → one undo step.
  if (!duplicating && reparented) {
    pruneEmptyAncestors(graph, originalParentId);
  }
  // 6. Placement absorption belongs to the same undoable gesture. Duplicate
  //    roots use plans captured from the final merged preview because the
  //    materialized nodes are not readable through the transaction shadow.
  for (const prepared of plan.absorptions) {
    applyPreparedSiblingReparent(graph, prepared);
  }
  if (!duplicating) maybeAbsorbAfterPlace(graph, nodeId);
}

/**
 * Begin one canvas drag from a resolved {@link NodeDragOrigin}.
 *
 * The origin is settled by the pointing adapter BEFORE the gesture exists, so
 * this never hit-tests, drills, or reads which element the pointer is over.
 */
export function startCanvasNodeDrag(
  context: SharedEngineContext,
  origin: NodeDragOrigin,
): CanvasNodeDragSession {
  return new CanvasNodeDrag(context, origin);
}
