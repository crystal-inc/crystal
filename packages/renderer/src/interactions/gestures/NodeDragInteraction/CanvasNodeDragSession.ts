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
 * THE OVERLAY MODEL IS UNCHANGED. Nothing here writes the document until the
 * terminal: translation rides presence as a WORLD override per node, structure
 * rides an owner-scoped `LocalScene` claim, and the graph learns about the
 * gesture exactly once, inside `gesture.commit('Move', …)`. A cancelled drag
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
  type OwnedLocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { getAutoLayoutConfig, hasComponent } from '@repo/engine/nodes';
import {
  applyPreparedSiblingReparent,
  maybeAbsorbAfterPlace,
  prepareSiblingAbsorption,
  pruneEmptyAncestors,
  type PreparedSiblingReparent,
  type DuplicateRootPlacement,
} from '@repo/engine/operations';
import {
  resolveAutoLayout,
  type LayoutChildInput,
  type LayoutConfig,
} from '@repo/engine/layout';
import {
  EMPTY_MODIFIERS,
  hasMod,
  type CanvasModifiers,
  type ModifierState,
} from '@repo/shared';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { NodeComponentOverride } from '../../../core/PresenceProvider';
import { effectiveSceneGraph } from '../../../rendering/helpers/effectiveSceneGraph';
import { NodeLiveEditSession } from '../../NodeLiveEditSession';
import { DragTracker } from '../../helpers/DragTracker';
import type { InteractionCancelReason } from '../../InteractionLayer';
import type { NodeDragOrigin } from './NodeDragOrigin';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import {
  AltDragDuplicator,
  type AltDragTerminalPlacement,
} from './AltDragDuplicator';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper } from './DragSnapHelper';
import {
  buildDragPlacementPlan,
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
      readonly operation: 'Move' | 'Duplicate';
      readonly rootIds: readonly string[];
      /** Whether the pointer ever crossed `MIN_DRAG_THRESHOLD`. */
      readonly travelled: boolean;
    }
  | { readonly kind: 'cancelled'; readonly reason: DragCancelCause }
  | { readonly kind: 'failed'; readonly reason: string };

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
  /**
   * The raw keys behind {@link modifiers}, defaulting to nothing held.
   *
   * TODO(task-6): delete this field and read `modifiers.snapBypass`. It exists
   * only so the snap-bypass truth table below survives this refactor verbatim;
   * see {@link snapBypassHeld}.
   */
  readonly heldKeys?: ModifierState;
}

export interface CanvasNodeDragSession {
  /** Feed one complete reading of the gesture's inputs. */
  sample(sample: DragSample): void;
  /**
   * End the gesture by LANDING it. One-shot: the plan, the mode and the history
   * label are frozen synchronously, and every later call returns this same
   * promise.
   */
  finish(input: {
    readonly cause: 'pointer-up' | 'escape';
    readonly finalSample?: DragSample;
  }): Promise<NodeDragOutcome>;
  /** End the gesture by ABANDONING it — no graph write, everything released. */
  cancel(cause: DragCancelCause): void;
}

/**
 * Whether this drag is currently off the snap grid.
 *
 * TODO(task-6): this is TODAY'S rule, stated verbatim so nothing about snapping
 * moves in the change that separated deep-select from duplicate. It is wrong
 * twice over — Option is the DUPLICATE modifier and must not disable snapping,
 * and the bypass is physical Control rather than either mod key — and Task 6
 * owns replacing it with `CanvasModifiers.snapBypass` alone. It cannot be
 * expressed through `normalizeCanvasModifiers` in the meantime: on a non-Apple
 * platform no normalized field carries `metaKey`, so routing it through the
 * vocabulary would silently change the truth table rather than preserve it.
 */
function snapBypassHeld(sample: DragSample): boolean {
  const keys = sample.heldKeys ?? EMPTY_MODIFIERS;
  return keys.altKey || hasMod(keys);
}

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
 * The gesture's mutable half.
 *
 * `null` when the press resolved to a node that is not in the scene — the
 * gesture still exists (it owns key subscriptions and a duplicate arming its
 * caller made) but has nothing to carry, and every act below is inert.
 *
 * TODO(task-6): today's Alt path REBUILDS this record mid-gesture when the
 * threshold-cross swaps the dragged node for its copy, which re-anchors the
 * drag at the crossing point. That is why the capture-once fields sit here
 * rather than beside the origin. Task 6's live mode switch removes the rebuild.
 */
interface DragActive {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  overlay: OwnedLocalScene;
  nodeId: string;
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
  /** Target world x/y computed from the last sample. */
  lastTargetX: number;
  lastTargetY: number;
  /**
   * Preview parent for the primary dragged node. `null` = root. Mirrors the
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
  private readonly altDuplicate: AltDragDuplicator;
  private readonly cursor = new DragTracker();
  private active: DragActive | null = null;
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
    this.altDuplicate = new AltDragDuplicator(context);
    this.dwell = new FrameEnterDwell(FRAME_ENTER_DELAY, (frameId) => {
      // Dwell fired — preview the primary node inside `frameId` via LocalScene.
      // No graph mutation: the renderer's merged view places the node under the
      // claimed parent, the real reparent waits for the terminal commit.
      if (!this.active) return;
      this.setPreviewParent(frameId);
      // Reposition under the new preview parent and re-publish presence so the
      // override x/y is local to the frame the node now previews inside.
      this.publishPreview();
      this.dropHighlight.set(frameId);
    });

    this.beginDrag(origin.primaryId, origin.anchorWorld);

    // Option/Alt drag: arm with every root the press resolved, so the entire
    // selection is duplicated once the pointer crosses the drag threshold.
    //
    // TODO(task-6): duplication is armed ONCE, at the press, and consumed by
    // the threshold cross — releasing Option mid-drag cannot undo it and
    // pressing Option mid-drag cannot start it. Task 6 replaces this whole
    // helper with a live mode derived from each sample; it is left exactly as
    // it was so this change carries no duplicate behaviour of its own.
    if (origin.modifiers.duplicate) {
      this.altDuplicate.arm(
        [...origin.rootIds],
        origin.primaryId,
        origin.anchorWorld,
      );
    }
  }

  sample(sample: DragSample): void {
    if (this.ended) return;
    if (!this.active) return;

    // Resolve pending alt-drag duplication once the pointer crosses threshold.
    // Copies stay in the owner-scoped LocalScene projection until terminal
    // materialization, so threshold-cross never opens an undo entry.
    if (this.altDuplicate.isPending) {
      const newId = this.altDuplicate.tryConsume(sample.pointerWorld);
      if (newId) this.swapDragTarget(newId, sample.pointerWorld);
      if (this.altDuplicate.isPending) return;
    }

    if (!this.cursor.update(sample.pointerWorld)) return;

    if (this.applySample(sample)) this.publishPreview();
  }

  finish(input: {
    readonly cause: 'pointer-up' | 'escape';
    readonly finalSample?: DragSample;
  }): Promise<NodeDragOutcome> {
    if (this.terminal !== null) return this.terminal;
    if (input.finalSample) this.sample(input.finalSample);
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

    const effectiveGraph = this.effectiveGraph();
    const plan = this.buildPlan(active, {
      terminal: true,
      graph: effectiveGraph,
    });
    const nodeId = active.nodeId;
    const stagedRootIds = [...this.altDuplicate.stagedRootIds];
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

    const rootIds = this.carriedRootIds();
    const staged = stagedPlacement(plan, nodeId);
    try {
      // The `finalize` REPLACES the primitive's default override write with the
      // reparent-aware body below (world-position-preserving `moveNode` + local
      // transform writes + reorder + prune), run inside the primitive's single
      // atomic. await ensures the commit lands before maybeAbsorbAfterPlace
      // reads the updated graph — prevents post-gesture flicker.
      await active.gesture.commit('Move', (graph) => {
        applyDragPlacementPlan(graph, {
          plan,
          state,
          nodeId,
          originalParentId: active.originalParentId,
          stagedRootIds,
          materializeStagedRoots: (target) =>
            this.altDuplicate.materialize(target, staged),
        });
      });
      if (stagedRootIds.length > 0) this.altDuplicate.markCommitted();
    } finally {
      state.tryReleaseLock(nodeId);
      this.release();
    }
    // TODO(task-6): an Alt-drag reports `'Move'` too. That is faithful to the
    // history label this gesture has always written — the label is literally
    // `'Move'` above — but it is the wrong NAME for what happened, and Task 6
    // is where the label and the operation both become `'Duplicate'`.
    return { kind: 'committed', operation: 'Move', rootIds, travelled };
  }

  /** The roots this gesture carries — the staged copies, else the dragged set. */
  private carriedRootIds(): readonly string[] {
    const staged = this.altDuplicate.stagedRootIds;
    return staged.length > 0
      ? [...staged]
      : this.multiSelect.getAllDraggedIds();
  }

  /**
   * Compute the drag target for this sample, apply axis-lock + snapping, and
   * run the dwell / reorder state machine. Everything it decides lands in
   * `active`, from which {@link buildPlan} reads.
   *
   * Returns whether there is anything to preview: a primary that has left the
   * scene mid-gesture leaves the last published frame standing rather than
   * republishing the rest of the selection around a hole.
   */
  private applySample(sample: DragSample): boolean {
    const active = this.active;
    if (!active) return false;

    const { nodeId, nodeStartWorldX, nodeStartWorldY, cursorStartWorld } =
      active;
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
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return false;

    // Snap using combined bounds of all dragged nodes.
    if (!snapBypassHeld(sample)) {
      const combinedBounds = this.multiSelect.computeCombinedBounds(
        { x: nodeStartWorldX, y: nodeStartWorldY },
        lockedCursor,
        effectiveGraph,
      );
      const snapDelta = this.snap.computeSnap(
        combinedBounds,
        this.multiSelect.getAllDraggedIds(),
        graph,
      );
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
    } else {
      this.snap.clearGuides();
    }

    active.lastTargetX = targetWorldX;
    active.lastTargetY = targetWorldY;

    // Auto-layout fast path: when the node's committed parent is an auto-layout
    // frame, drag reorders siblings along the layout axis via the owned overlay
    // instead of free-positioning + reparent. No graph mutation.
    const parentNode = node.parentId
      ? effectiveGraph.getNode(node.parentId)
      : null;
    const parentLayout = parentNode?.components.children?.layout;
    if (parentLayout) {
      this.reorderInAutoLayout(
        nodeId,
        targetWorldX,
        targetWorldY,
        node.parentId!,
        parentLayout,
        graph,
      );
      return true;
    }

    const transform = node.components.transform;
    const draggedBounds: Bounds = {
      x: targetWorldX,
      y: targetWorldY,
      width: transform.width,
      height: transform.height,
    };
    const candidateParentId = this.findDropTarget(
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
    const worldTargets = new Map<string, Point>();

    // Emit a WORLD target, skipping a node that has vanished from the scene.
    const setTarget = (id: string, x: number, y: number): void => {
      if (!graph.getNode(id)) return;
      worldTargets.set(id, { x, y });
    };

    // Primary — the WORLD target.
    setTarget(active.nodeId, active.lastTargetX, active.lastTargetY);

    // Secondary selected nodes track the primary's world delta (they never
    // reparent).
    const correctedDx = active.lastTargetX - active.nodeStartWorldX;
    const correctedDy = active.lastTargetY - active.nodeStartWorldY;
    for (const [id, startWorld] of this.multiSelect.getStartPositions()) {
      setTarget(id, startWorld.x + correctedDx, startWorld.y + correctedDy);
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

    const rootPlacements = this.stagedRootPlacements(
      graph,
      active,
      worldTargets,
      reorder,
    );

    return buildDragPlacementPlan({
      worldTargets,
      rootPlacements,
      primaryParentId: active.previewParentId,
      reorder,
      siblingReflow: active.siblingReflow,
      absorptions: terminal ? this.prepareAbsorptions(rootPlacements) : [],
      carriedRootIds: this.carriedRootIds(),
    });
  }

  /**
   * Where each STAGED duplicate copy lands, in the local space of the parent it
   * lands under.
   *
   * Empty for a plain Move: a Move places no root, it writes the world targets
   * above through the commit's own world→local conversion.
   */
  private stagedRootPlacements(
    graph: SceneGraphLike,
    active: DragActive,
    worldTargets: ReadonlyMap<string, Point>,
    reorder: DragReorderPlacement | null,
  ): ReadonlyMap<string, DuplicateRootPlacement> {
    const placements = new Map<string, DuplicateRootPlacement>();
    const primaryIndex = reorder?.order.indexOf(active.nodeId);
    for (const id of this.altDuplicate.stagedRootIds) {
      const node = graph.getNode(id);
      const target = worldTargets.get(id);
      if (!node || !target) continue;
      const isPrimary = id === active.nodeId;
      const parentId = isPrimary ? active.previewParentId : node.parentId;
      const offset = getParentWorldOffset(graph, parentId);
      placements.set(id, {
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
   * Only staged roots need them prepared up front: a materialized node is not
   * readable through the transaction shadow, so the plan is captured from the
   * final merged preview instead. A plain Move absorbs through
   * `maybeAbsorbAfterPlace` against the graph it has just written.
   */
  private prepareAbsorptions(
    rootPlacements: ReadonlyMap<string, DuplicateRootPlacement>,
  ): readonly PreparedSiblingReparent[] {
    const stagedRootIds = this.altDuplicate.stagedRootIds;
    if (stagedRootIds.length === 0) return [];
    const rootTransforms = new Map<string, Point>();
    for (const [id, placement] of rootPlacements) {
      if (placement.transform) rootTransforms.set(id, placement.transform);
    }
    const terminalGraph = this.effectiveGraph(rootTransforms);
    const unavailableChildIds = new Set([
      ...stagedRootIds,
      ...this.altDuplicate.stagedSourceNodeIds,
    ]);
    const absorptions: PreparedSiblingReparent[] = [];
    for (const stagedRootId of stagedRootIds) {
      const prepared = prepareSiblingAbsorption(terminalGraph, stagedRootId);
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
   * drag's node set is stable within one gesture, so the accumulator lands on
   * exactly the dragged + displaced ids.
   *
   * A drag override carries the FULL transform component (see
   * {@link NodeComponentOverride}): the node's committed width/height/rotation
   * (unchanged by a translation) plus the plan's WORLD x/y. The body backends
   * convert world → their own local frame; chrome reads it verbatim.
   */
  private publishPreview(): void {
    const active = this.active;
    if (!active) return;
    const graph = this.effectiveGraph();
    const plan = this.buildPlan(active, { terminal: false, graph });
    for (const [id, target] of plan.worldTargets) {
      const node = graph.getNode(id);
      if (!node) continue;
      const patch: NodeComponentOverride = {
        transform: { ...node.components.transform, x: target.x, y: target.y },
      };
      active.gesture.preview({ kind: 'node', id, patch });
    }
  }

  private findDropTarget(
    draggedBounds: Bounds,
    excludeIds: Set<string>,
  ): string | null {
    const graph = this.context.state.getGraph();
    const { isEscapeLocked } = this.context.state.getLocks();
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
   * Reorder the primary node within its auto-layout parent via the owned overlay.
   * Computes the insertion index by sibling midpoints (same as the legacy graph
   * path), then writes a fractional index between the neighbours at that slot so
   * the renderer's merged child sort places the node there. Records the intended
   * full sibling order for the commit.
   */
  private reorderInAutoLayout(
    nodeId: string,
    worldX: number,
    worldY: number,
    parentId: string,
    layout: LayoutConfig,
    graph: SceneGraphLike,
  ): void {
    const parent = graph.getNode(parentId);
    if (!parent || !hasComponent(parent, 'children')) return;

    const entries = this.context.localScene.getEffectiveChildEntries(parentId);
    const siblings = entries.map((entry) => entry.id);
    const isHorizontal = layout.mode === 'horizontal';
    const parentOffset = getParentWorldOffset(graph, parentId);

    // Convert world position to parent-local along the layout axis.
    const localPos = isHorizontal
      ? worldX - parentOffset.x
      : worldY - parentOffset.y;

    // Find insertion index based on sibling midpoints.
    let newIndex = siblings.length;
    for (let i = 0; i < siblings.length; i++) {
      const sibId = siblings[i]!;
      if (sibId === nodeId) continue;
      const sib = this.context.localScene.getEffectiveNode(sibId);
      if (!sib) continue;
      const tr = sib.components.transform;
      const mid = isHorizontal ? tr.x + tr.width / 2 : tr.y + tr.height / 2;
      if (localPos < mid) {
        newIndex = i;
        break;
      }
    }

    const currentIndex = siblings.indexOf(nodeId);
    // When the node is already at (or adjacent above) the target slot the
    // reorder is a no-op — mirrors the legacy guard so we don't thrash the
    // overlay. The merged order (and thus the sibling reflow) is unchanged, so
    // re-publish the existing reflow against the current merged order and stop.
    if (currentIndex === newIndex || currentIndex === newIndex - 1) {
      this.publishSiblingReflow(nodeId, parentId, layout, graph);
      return;
    }

    const newOrder = siblings.filter((id) => id !== nodeId);
    const insertAt = Math.min(newIndex, newOrder.length);
    newOrder.splice(insertAt, 0, nodeId);

    // Derive a fractional index that places the node between its new neighbours
    // in the renderer's merged child sort. Read the live committed indices of
    // the surrounding siblings.
    const indexOf = (id: string): string | null =>
      entries.find((entry) => entry.id === id)?.index ?? null;
    const prevId = insertAt > 0 ? newOrder[insertAt - 1]! : null;
    const nextId =
      insertAt + 1 < newOrder.length ? newOrder[insertAt + 1]! : null;
    const prevIndex = prevId ? indexOf(prevId) : null;
    const nextIndex = nextId ? indexOf(nextId) : null;
    const fractional = indexBetween(prevIndex, nextIndex);

    const structureOverlay =
      this.altDuplicate.overlayFor(nodeId) ?? this.active!.overlay;
    structureOverlay.reorder(nodeId, fractional);
    this.active!.reorderIntent = { parentId, order: newOrder };

    // Recompute the live sibling reflow against the now-updated merged order so
    // the displaced siblings shift to open a gap under the cursor.
    this.publishSiblingReflow(nodeId, parentId, layout, graph);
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
  private publishSiblingReflow(
    draggedId: string,
    parentId: string,
    layout: LayoutConfig,
    graph: SceneGraphLike,
  ): void {
    const active = this.active;
    if (!active) return;
    const frame = graph.getNode(parentId);
    if (!frame || !hasComponent(frame, 'children')) return;

    // Build childInputs from the merged (reorder-aware) order, mirroring
    // Auto-layout projection: skip children that don't participate in flow.
    const mergedEntries =
      this.context.localScene.getEffectiveChildEntries(parentId);
    const childInputs: LayoutChildInput[] = [];
    for (const entry of mergedEntries) {
      const child = entry.node;
      if (!getAutoLayoutConfig(child).participates) continue;
      childInputs.push({
        id: child.id,
        transform: child.components.transform,
        layoutChild: child.components.layoutChild,
      });
    }

    const { children: results } = resolveAutoLayout(
      frame.components.transform,
      layout,
      childInputs,
    );

    const reflow = new Map<string, Point>();
    for (const [childId, result] of results) {
      // The dragged node floats under the cursor — never pin it to its flow slot.
      if (childId === draggedId) continue;
      reflow.set(childId, { x: result.x, y: result.y });
    }
    active.siblingReflow = reflow;
  }

  private setPreviewParent(parentId: string | null): void {
    const active = this.active;
    if (!active) return;
    const structureOverlay =
      this.altDuplicate.overlayFor(active.nodeId) ?? active.overlay;
    if (parentId === active.originalParentId) {
      // Back to the committed parent — drop any reparent claim so the renderer
      // falls back to the real parent.
      structureOverlay.releaseReparent(active.nodeId);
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
      structureOverlay.reparent(active.nodeId, parentId);
    }
    active.previewParentId = parentId;
  }

  /**
   * Release everything the gesture holds. Idempotent, and the only way out —
   * both the terminal's `finally` and every cancellation land here.
   */
  private release(): void {
    // Cancel the gesture FIRST — the primitive owns presence, so this nulls the
    // presence frame (and releases any of its own overrides). Idempotent after a
    // commit/cancel already ran on this gesture. The reparent + reorder claims
    // share the same owner capability, so the gesture terminal path also
    // releases this session's reparent and reorder claims.
    this.active?.gesture.cancel();
    this.dropHighlight.set(null);
    this.snap.clearGuides();
    this.multiSelect.clear();
    this.altDuplicate.clear();
    this.cursor.end();
    this.active = null;
  }

  /** Set up the carried state for dragging a given node from a pointer position. */
  private beginDrag(nodeId: string, worldPoint: Point): void {
    const graph = this.context.state.getGraph();
    const effectiveGraph = this.effectiveGraph();
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return;
    const worldPos = graph.getNode(nodeId)
      ? this.context.worldTransformCache.get(graph, nodeId)
      : getWorldTransform(effectiveGraph, nodeId);
    const descendantIds = graph.getNode(nodeId)
      ? graph.getDescendants(nodeId).map((descendant) => descendant.id)
      : this.altDuplicate.getDescendantIds(nodeId);

    this.multiSelect.init(
      nodeId,
      worldPoint,
      this.context.state,
      effectiveGraph,
    );

    // Arm the live-edit session. `overlay: 'presence'` forces the presence
    // backend (drag overrides carry WORLD coords the presence render path
    // converts) AND is what makes `begin(nodeIds)` seed the in-flight frame, so a
    // handle/label observer sees the gesture before the first sample.
    const overlay = this.context.localScene.forOwner(Symbol('node-drag'));
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'drag',
    });
    gesture.begin(this.multiSelect.getAllDraggedIds());

    const parentId = node.parentId ?? null;
    this.active = {
      gesture,
      overlay,
      nodeId,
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

  /**
   * Swap the dragged node mid-gesture, after alt-drag duplication.
   *
   * TODO(task-6): this RE-ANCHORS the gesture at the crossing point, so a copy
   * trails the pointer by however far it travelled before the threshold. Left
   * exactly as it was — Task 6 replaces the whole arming-at-the-press model with
   * a mode derived per sample, and changing the anchoring here first would
   * change duplicate behaviour inside a change that must not.
   */
  private swapDragTarget(newNodeId: string, worldPoint: Point): void {
    this.dropHighlight.set(null);
    // Cancel the outgoing gesture (clears its seeded presence frame + any
    // overrides on the original node) and drop any stale overlay claim before
    // re-arming a fresh gesture on the freshly duplicated copy.
    this.active?.gesture.cancel();
    this.beginDrag(newNodeId, worldPoint);
  }
}

/** The staged copies' placement, in the shape the alt-drag materializer speaks. */
function stagedPlacement(
  plan: DragPlacementPlan,
  primaryId: string,
): AltDragTerminalPlacement {
  const rootTransforms = new Map<string, { x: number; y: number }>();
  let primaryIndex: number | undefined;
  for (const [id, placement] of plan.rootPlacements) {
    if (placement.transform) rootTransforms.set(id, placement.transform);
    if (id === primaryId) primaryIndex = placement.index;
  }
  return {
    finalPrimaryParentId: plan.primaryParentId,
    rootTransforms,
    ...(primaryIndex !== undefined ? { primaryIndex } : {}),
  };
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
    readonly stagedRootIds: readonly string[];
    readonly materializeStagedRoots: (graph: SceneGraphLike) => void;
  },
): void {
  const { plan, state, nodeId, originalParentId, stagedRootIds } = input;
  const stagedRootSet = new Set(stagedRootIds);
  const reparented = plan.primaryParentId !== originalParentId;

  // 1. Materialize staged Alt-drag copies in their FINAL state. Newly added Yjs
  // nodes are not visible through SceneGraph's shadow until the outer atomic
  // closes, so their parent/transform/index must be authored on the detached
  // snapshots rather than patched after addNode.
  input.materializeStagedRoots(graph);
  // 2. Reparent the primary node if the preview moved it to a new parent.
  if (stagedRootIds.length === 0 && reparented) {
    state.moveNode(nodeId, plan.primaryParentId);
  }
  // 3. Write final positions. The plan's targets are WORLD; convert to LOCAL
  //    relative to each node's now-committed parent. The primary was reparented
  //    in step 2, so every node's current `parentId` IS its final parent.
  for (const [id, target] of plan.worldTargets) {
    if (stagedRootSet.has(id)) continue;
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
  if (stagedRootIds.length === 0 && reparented) {
    pruneEmptyAncestors(graph, originalParentId);
  }
  // 6. Placement absorption belongs to the same undoable gesture. Staged roots
  //    use plans captured from the final merged preview because the materialized
  //    nodes are not readable through the transaction shadow.
  for (const prepared of plan.absorptions) {
    applyPreparedSiblingReparent(graph, prepared);
  }
  if (stagedRootIds.length === 0) maybeAbsorbAfterPlace(graph, nodeId);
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
