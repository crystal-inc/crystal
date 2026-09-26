/**
 * Handles dragging nodes across the canvas.
 *
 * - Hit-tests and resolves which node to drag (respects component hierarchy)
 * - Supports multi-selection drag (all selected nodes move together)
 * - Snaps to siblings using combined bounds of all dragged nodes
 * - Detects drop target frames with dwell-based absorption
 * - Alt+drag duplicates the node (or creates instance for components)
 *
 * Transform state flow (OVERLAY model — read-only-core compatible):
 * - pointerdown: cache pre-drag world start of every dragged node; arm a
 *   `NodeLiveEditSession` (kind `'drag'`, presence backend) and seed the presence frame.
 * - pointermove: drive OVERLAYS, never the graph:
 *     • translation → `gesture.preview({ kind:'node', patch:{ transform } })`
 *       per dragged id (WORLD x/y). The primitive lands each on the presence
 *       overlay (kind `'drag'`); the canvas renderer merges via
 *       `effectiveTransform`, the render-core mirror via `PresenceModifierBridge`.
 *       NO graph write.
 *     • reparent (dwell into a frame) → `overlay.reparent(id, frameId)`.
 *       This LocalScene claim is NodeDrag's OWN overlay logic (the primitive
 *       doesn't own it); the renderer places the shape under the ghost parent.
 *     • reorder (auto-layout flow) → `overlay.reorder(id, fractionalIndex)`.
 *   The graph stays the single source of truth; every consumer that reads the
 *   merged view (canvas, render-core) sees the gesture live, but the document
 *   is untouched.
 * - pointerup: `gesture.commit('Move', finalize)` applies the final intended
 *   state ONCE — the `finalize` REPLACES the primitive's default override write
 *   with the reparent-aware body: real transform writes + real `moveNode`
 *   reparent + real `reorderChildren` + prune, then `maybeAbsorbAfterPlace`.
 *   Exactly one labeled undo entry. The gesture terminal path releases presence
 *   plus the complete owner-bound LocalScene projection.
 * - pointercancel: `gesture.cancel()` releases both preview channels, NO commit.
 *   The node snaps back automatically because the graph was never touched.
 *
 * Alt-drag copies are detached snapshots projected as LocalScene ghosts after
 * threshold-cross. The terminal `Move` action materializes those copies and
 * applies their final structure/transforms in the same atomic write.
 */
import {
  getParentWorldOffset,
  mapAffinePoint,
  invertAffine,
  getWorldTransform,
  type Bounds,
  type Point,
} from '@repo/engine/geometry';
import {
  findClickTarget,
  indexBetween,
  nodeSceneTarget,
  type OwnedLocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import {
  instanceEffectiveHitBox,
  resolvedTargetContexts,
  resolveSelectedTargets,
  selectedNodeIds,
} from '../../../selection/projectSceneSelection';
import { hitTestGrab } from '../../helpers/hitTestGrab';
import {
  componentFieldTarget,
  canAcceptChildInGraph,
  hasComponent,
  resolveEditDecision,
} from '@repo/engine/nodes';
import {
  applyPreparedSiblingReparent,
  maybeAbsorbAfterPlace,
  prepareSiblingAbsorption,
  pruneEmptyAncestors,
  type PreparedSiblingReparent,
} from '@repo/engine/operations';
import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  isCurrentFlexFlowChild,
  resolveFlexLayout,
  resolveTransformedFlowReservation,
} from '@repo/engine/layout';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import type { NodeComponentOverride } from '../../../core/PresenceProvider';
import { effectiveSceneGraph } from '../../../rendering/helpers/effectiveSceneGraph';
import { drawnScene } from '../../../rendering/helpers/presenceSceneGraph';
import { drawnSceneRead } from '../../helpers/drawnSceneRead';
import type { CanvasInteraction } from '../../CanvasInteraction';
import { NodeLiveEditSession } from '../../NodeLiveEditSession';
import { FrameEnterDwell } from './FrameEnterDwell';
import { DropHighlight } from './DropHighlight';
import {
  AltDragDuplicator,
  type AltDragTerminalPlacement,
} from './AltDragDuplicator';
import { MultiSelectDrag } from './MultiSelectDrag';
import { DragSnapHelper, type DragSnapSession } from './DragSnapHelper';
import {
  autoLayoutWorldAffine,
  canInsertAutoLayoutChild,
  chooseAutoLayoutInsertion,
  findCanvasInsertionTarget,
  publishAutoLayoutInsertion,
} from '../../../render-core/chrome/AutoLayoutInsertionPreview';
import {
  insertionSegment,
  type AutoLayoutCanvasInput,
} from '../../../render-core/chrome/autoLayoutCanvasGeometry';
import { DragTracker } from '../../helpers/DragTracker';
import { hasMod } from '@repo/shared';
import { isModifierKeyEvent } from '../../../shortcuts/matching';
import { FRAME_ENTER_DELAY, DROP_OVERLAP_THRESHOLD } from '../../../config';

/**
 * Intended reorder position for the primary node within an auto-layout parent,
 * recorded during the gesture and replayed on commit. We store the target
 * sibling order (ids) so the commit reapplies it with one `reorderChildren`.
 */
interface ReorderIntent {
  parentId: string;
  order: readonly string[];
}

const MOVE_PROPERTY = componentFieldTarget('transform', ['x']);

interface MoveState {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  snap: DragSnapSession;
  overlay: OwnedLocalScene;
  nodeId: string;
  nodeStartWorldX: number;
  nodeStartWorldY: number;
  excludeIds: Set<string>;
  /** Target world x/y computed on the last pointermove. */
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
  siblingReflow: Map<string, { x: number; y: number }>;
  /**
   * Last pointer world position seen on a pointermove. Cached so a modifier key
   * pressed/released MID-gesture (no pointer move) can recompute the drag from
   * the same cursor point (Shift-axis-lock snap-without-moving).
   */
  lastWorldPoint: Point;
  /** Whether Shift was held on the last move/key event (axis-lock state). */
  shiftHeld: boolean;
  snapBypass: boolean;
  /** Pointer world position at pointerdown — the axis-lock delta origin. */
  cursorStartWorld: Point;
}

export class NodeDragInteraction implements CanvasInteraction {
  private moveState: MoveState | null = null;
  private readonly dropHighlight: DropHighlight;
  private readonly dwell: FrameEnterDwell;
  private readonly multiSelect: MultiSelectDrag;
  private readonly snap: DragSnapHelper;
  private readonly altDuplicate: AltDragDuplicator;
  private readonly cursor = new DragTracker();
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
    this.dropHighlight = new DropHighlight(context);
    this.multiSelect = new MultiSelectDrag();
    this.snap = new DragSnapHelper(context);
    this.altDuplicate = new AltDragDuplicator(context);
    this.dwell = new FrameEnterDwell(FRAME_ENTER_DELAY, (frameId) =>
      this.enterPreviewParent(frameId),
    );
  }

  /** Timer expiry and release-before-expiry use the same placement path. */
  private enterPreviewParent(frameId: string): void {
    const ms = this.moveState;
    if (!ms) return;
    this.setPreviewParent(frameId);
    this.applyDrag(ms.shiftHeld, ms.snapBypass);
    this.dropHighlight.set(ms.previewParentId);
  }

  private findDropTarget(
    draggedBounds: Bounds,
    excludeIds: Set<string>,
    pointer: Point,
  ): string | null {
    const { isEscapeLocked } = this.context.state.getLocks();
    const nodeId = this.moveState?.nodeId;
    const effective = this.effectiveGraph();
    const dragged = nodeId ? effective.getNode(nodeId) : null;
    if (draggedBounds.width * draggedBounds.height <= 0) return null;
    return findCanvasInsertionTarget(this.context, pointer, {
      excluded: excludeIds,
      draggedBounds,
      overlapThreshold: DROP_OVERLAP_THRESHOLD,
      blocked: (id) => !!nodeId && isEscapeLocked(nodeId, id),
      accepts: (target, graph) =>
        !dragged || canAcceptChildInGraph(graph, target, dragged),
    });
  }

  onPointerDown(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move') return false;

    const state = this.context.state;
    const { graph, unindexed } = drawnScene(
      state.getGraph(),
      this.context.worldTransformCache,
      this.context.presence.getLocalPresence(),
      this.context.localScene,
    );

    const viewport = this.context.state.getViewport();
    // Body grab resolver: a selected slice is grabbable from its interior and
    // every element is grabbable from within GRAB_HIT_PADDING of the shape it
    // draws — of the shape as DRAWN, so a press agrees with the hover outline
    // it was aiming at.
    const selectedIds = selectedNodeIds(state.getSelection());
    const rawHitId = hitTestGrab(
      graph,
      worldPoint,
      viewport,
      this.context.spatialIndex,
      selectedIds,
      // An instance's box follows the component it renders, so a drag has to be
      // offered the same block a click is — otherwise a resized source makes the
      // element selectable in one place and draggable in another.
      instanceEffectiveHitBox(drawnSceneRead(this.context)),
      unindexed,
    );
    if (!rawHitId) return false;

    const nodeId = this.resolveDragTarget(e, rawHitId, graph, state);
    if (!nodeId) return false;

    return this.beginDragFor(e, nodeId, worldPoint);
  }

  /**
   * Arm a move gesture on a SPECIFIC node from `grabPoint` (world). The single
   * entry point every grab surface funnels through: the body hit-test above,
   * and — for surfaces painted OUTSIDE the node body (so they can't be
   * hit-tested) — a caller that already resolved the target, e.g. a container's
   * name LABEL sitting above the frame (SelectionHandler). A pointerup with no
   * movement stays a pure select: `onPointerUp` commits only on a real delta.
   */
  beginDragFor(e: PointerEvent, nodeId: string, grabPoint: Point): boolean {
    if (!this.canMoveSelection()) return false;
    this.beginDrag(nodeId, grabPoint);

    // Subscribe to modifier keys for the gesture's lifetime so Shift press/release
    // re-computes the axis-lock live without a pointer move.
    this.unsubKeyDown = this.context.keyboard.onKeydown(this.onKeyChange);
    this.unsubKeyUp = this.context.keyboard.onKeyup(this.onKeyChange);

    // Alt+drag: arm with ALL selected nodes so the entire selection is
    // duplicated once the pointer crosses the drag threshold.
    if (e.altKey) {
      const selectedIds = selectedNodeIds(this.context.state.getSelection());
      this.altDuplicate.arm([...selectedIds], nodeId, grabPoint);
    }
    return true;
  }

  /** Canvas movement follows the same Engine property decision as every edit path. */
  private canMoveSelection(): boolean {
    const selection = this.context.state.getSelection();
    const targets = resolveSelectedTargets(
      selection,
      drawnSceneRead(this.context),
    );
    if (targets.length !== selection.targets.size) return false;
    return resolveEditDecision({
      property: MOVE_PROPERTY,
      targets: resolvedTargetContexts(targets),
    }).enabled;
  }

  /**
   * Whether this gesture has become a DRAG — the pointer travelled past
   * `exceedsDragThreshold` at some point since the press. Sticky for the lifetime
   * of the gesture, and false again once it ends.
   *
   * Published because a caller that armed the drag has to distinguish a drag
   * from a click at pointerup, and the tracker below is already the one thing
   * that knows: a caller re-measuring the pointer itself would be a second
   * answer to the same question, agreeing with this one only for as long as
   * nobody retunes the threshold.
   */
  get hasMovedPastThreshold(): boolean {
    return this.cursor.hasCrossedThreshold;
  }

  onPointerMove(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.moveState) return;

    // Resolve pending alt-drag duplication once the pointer crosses threshold.
    // Copies stay in the owner-scoped LocalScene projection until terminal
    // materialization, so threshold-cross never opens an undo entry.
    if (this.altDuplicate.isPending) {
      const newId = this.altDuplicate.tryConsume(worldPoint);
      if (newId) this.swapDragTarget(newId, worldPoint);
      if (this.altDuplicate.isPending) return;
    }

    const drag = this.cursor.update(
      worldPoint,
      this.context.state.getViewport().scale,
    );
    // Below the threshold the press is still a click: nothing moves.
    if (!drag?.pastThreshold) return;

    this.moveState.lastWorldPoint = worldPoint;
    this.moveState.shiftHeld = e.shiftKey;
    this.applyDrag(e.shiftKey, e.altKey || hasMod(e));
  }

  /**
   * Mid-gesture modifier change (Shift / Alt / Cmd / Ctrl press or release).
   * Recomputes the drag from the LAST pointer position and re-publishes presence
   * so the axis-lock (Shift) snaps on/off the instant the key changes, WITHOUT
   * the pointer moving — the snap-without-moving behavior. Keyed on the
   * physical modifier KEY (press AND release) rather than held state so a keyUP
   * — where e.shiftKey is already false — is not missed.
   */
  private readonly onKeyChange = (e: KeyboardEvent): void => {
    if (!this.moveState) return;
    if (!isModifierKeyEvent(e)) return;
    // alt-drag duplication is still pending (threshold not crossed): a key event
    // here has nothing to recompute.
    if (this.altDuplicate.isPending) return;
    this.moveState.shiftHeld = e.shiftKey;
    this.applyDrag(e.shiftKey, e.altKey || hasMod(e));
  };

  /**
   * Compute the drag target for the current `lastWorldPoint`, apply Shift
   * axis-lock + snapping, run the dwell / reorder state machine, and publish
   * presence. Shared by `onPointerMove` (pointer drives it) and `onKeyChange`
   * (a modifier change re-runs it from the cached pointer position).
   */
  private applyDrag(shiftKey: boolean, snapBypass: boolean): void {
    const ms = this.moveState;
    if (!ms) return;
    publishAutoLayoutInsertion(this.context, null);
    ms.snapBypass = snapBypass;

    const {
      nodeId,
      nodeStartWorldX,
      nodeStartWorldY,
      excludeIds,
      cursorStartWorld,
    } = ms;
    const worldPoint = ms.lastWorldPoint;
    let dx = worldPoint.x - cursorStartWorld.x;
    let dy = worldPoint.y - cursorStartWorld.y;

    // Shift axis-lock: constrain to the dominant axis. The dominated
    // delta collapses to zero so the node moves on a single axis.
    if (shiftKey) {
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

    const state = this.context.state;
    const graph = state.getGraph();
    const effectiveGraph = this.effectiveGraph();
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return;

    // Snap using combined bounds of all dragged nodes.
    if (!snapBypass) {
      const combinedBounds =
        this.multiSelect.computeCombinedBounds(lockedCursor);
      const snapDelta = ms.snap.computeSnap(combinedBounds, graph);
      targetWorldX += snapDelta.dx;
      targetWorldY += snapDelta.dy;
    } else {
      this.snap.clearGuides();
    }

    ms.lastTargetX = targetWorldX;
    ms.lastTargetY = targetWorldY;

    // Within the current Auto Layout parent, dragging is an order edit. Once
    // the dragged box leaves that parent, it rejoins the ordinary reparent
    // state machine so an Auto Layout child can escape or enter another frame.
    const parentNode = node.parentId
      ? effectiveGraph.getNode(node.parentId)
      : null;
    const parentLayout = parentNode?.components.children?.flexLayout;
    let candidateParentId: string | null | undefined;
    const isFlowChild = isCurrentFlexFlowChild(node);
    if (
      parentLayout &&
      isFlowChild &&
      this.altDuplicate.stagedRootIds.length === 0
    ) {
      const transform = node.components.transform;
      candidateParentId = this.findDropTarget(
        {
          x: targetWorldX,
          y: targetWorldY,
          width: transform.width,
          height: transform.height,
        },
        excludeIds,
        lockedCursor,
      );
    }
    if (
      parentLayout &&
      isFlowChild &&
      this.altDuplicate.stagedRootIds.length > 0
    ) {
      candidateParentId = node.parentId;
    }
    if (parentLayout && isFlowChild && candidateParentId === node.parentId) {
      this.reorderInAutoLayout(
        nodeId,
        lockedCursor.x,
        lockedCursor.y,
        node.parentId!,
        graph,
      );
      this.publishPresence();
      return;
    }
    if (parentLayout && isFlowChild) {
      const ms = this.moveState!;
      const structureOverlay =
        this.altDuplicate.overlayFor(nodeId) ?? ms.overlay;
      for (const id of ms.reorderIntent?.order ??
        this.multiSelect.getAllDraggedIds()) {
        structureOverlay.releaseReorder(id);
      }
      ms.reorderIntent = null;
      ms.siblingReflow.clear();
    }

    const t = node.components.transform;
    const draggedBounds: Bounds = {
      x: targetWorldX,
      y: targetWorldY,
      width: t.width,
      height: t.height,
    };
    candidateParentId ??= this.findDropTarget(
      draggedBounds,
      excludeIds,
      lockedCursor,
    );

    // Dwell state machine — three cases, keyed on the relationship between the
    // pointer's candidate frame and the current PREVIEW parent.
    const current = ms.previewParentId;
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

    // Publish translation overrides for the primary + secondary nodes every
    // frame. Each override is LOCAL to that node's effective parent.
    this.publishPresence();
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.moveState) {
      this.cleanup();
      return;
    }

    const state = this.context.state;

    // pointercancel — clear overlays, no commit. Nothing lands in the undo
    // stack; the scene was never touched, so it snaps back automatically.
    if (e.type === 'pointercancel') {
      this.dwell.cancel();
      this.cleanup();
      return;
    }

    // If a dwell is still counting when the pointer lifts, fire it so releasing
    // the mouse inside a frame still absorbs into it.
    const flushedFrame = this.dwell.flush();
    if (flushedFrame !== null) this.enterPreviewParent(flushedFrame);

    // Snapshot the final intended state from the overlays, then apply it ONCE
    // inside a single labeled atomic commit. UndoManager captures one A→B delta
    // representing the whole gesture.
    const gesture = this.moveState.gesture;
    const nodeId = this.moveState.nodeId;
    const finalParentId = this.moveState.previewParentId;
    const originalParentId = this.moveState.originalParentId;
    const pendingReorderIntent = this.moveState.reorderIntent;
    const reorderIntent = pendingReorderIntent
      ? {
          parentId: pendingReorderIntent.parentId,
          order: this.context.localScene
            .getEffectiveChildEntries(pendingReorderIntent.parentId)
            .map(({ id }) => id),
        }
      : null;
    const overrides = this.collectOverrides();
    const stagedRootIds = [...this.altDuplicate.stagedRootIds];

    // ZERO-DISTANCE GUARD: a pure click (or a drag returned to its start) must NOT
    // commit. `beginDrag` arms `moveState` on pointerdown for ANY hit node — and,
    // from the selection box, for a press over no element at all — so a plain
    // click reaches here with overrides equal to the nodes' committed
    // transforms. Writing that unchanged transform is a CRDT no-op that still
    // re-serializes the node — so render-core re-bakes its tiles on EVERY click
    // (expensive on text/gradient tiles) — AND pushes a spurious 'Move' entry onto
    // the undo stack, dirtying the document. Commit ONLY when the gesture actually
    // changed something: a reparent, an auto-layout reorder, or a transform that
    // differs from the committed value. (When reparented, override coords are in the
    // NEW parent's space, so the transform compare is meaningful only for the
    // same-parent case — which is exactly the zero-distance click we guard against.)
    const effectiveGraph = this.effectiveGraph();
    const stagedRootSet = new Set(stagedRootIds);
    const stagedRootTransforms = new Map<string, { x: number; y: number }>();
    for (const id of stagedRootIds) {
      const node = effectiveGraph.getNode(id);
      const override = overrides.get(id)?.transform;
      if (!node || !override) continue;
      const parentId = id === nodeId ? finalParentId : node.parentId;
      const offset = getParentWorldOffset(effectiveGraph, parentId);
      stagedRootTransforms.set(id, {
        x: (override.x ?? node.components.transform.x) - offset.x,
        y: (override.y ?? node.components.transform.y) - offset.y,
      });
    }
    const stagedPrimaryIndex = reorderIntent?.order.indexOf(nodeId);
    const reparented = finalParentId !== originalParentId;
    const transformChanged = [...overrides].some(([id, ov]) => {
      const node = effectiveGraph.getNode(id);
      const t = node?.components.transform;
      if (!t) return true; // node gone — let the commit path handle it
      // A drag override carries the FULL transform; its x/y are WORLD. Compare
      // against the node's WORLD position (committed-parent offset + local). A pure
      // click leaves the world position unchanged → no commit. (Only the same-parent
      // case matters here; a reparent already set `reparented` above.)
      const ovT = ov.transform;
      const off = getParentWorldOffset(effectiveGraph, node.parentId);
      return (
        (ovT?.x !== undefined && ovT.x !== t.x + off.x) ||
        (ovT?.y !== undefined && ovT.y !== t.y + off.y)
      );
    });
    if (!reparented && !reorderIntent && !transformChanged) {
      // Pure click / no-op gesture: release the lock + clear overlays (presence,
      // guides, cursor) WITHOUT a commit. The scene + undo stack are left
      // untouched. What the click SELECTS is not decided here and never was —
      // a grab that came through the canvas hit-test already selected its node
      // at the press, and one that came through the selection box leaves the
      // answer to `SelectionHandler`, which settles it on this same release.
      state.tryReleaseLock(nodeId);
      this.cleanup();
      return;
    }

    const terminalPlacement: AltDragTerminalPlacement = {
      finalPrimaryParentId: finalParentId,
      rootTransforms: stagedRootTransforms,
      ...(stagedPrimaryIndex !== undefined && stagedPrimaryIndex >= 0
        ? { primaryIndex: stagedPrimaryIndex }
        : {}),
    };
    const preparedAbsorptions: PreparedSiblingReparent[] = [];
    if (stagedRootIds.length > 0) {
      const terminalGraph = this.effectiveGraph(stagedRootTransforms);
      const unavailableChildIds = new Set([
        ...stagedRootIds,
        ...this.altDuplicate.stagedSourceNodeIds,
      ]);
      for (const stagedRootId of stagedRootIds) {
        const prepared = prepareSiblingAbsorption(terminalGraph, stagedRootId);
        if (!prepared) continue;
        const children = prepared.children.filter(({ id }) => {
          if (unavailableChildIds.has(id)) return false;
          unavailableChildIds.add(id);
          return true;
        });
        if (children.length > 0) {
          preparedAbsorptions.push({ ...prepared, children });
        }
      }
    }

    try {
      // The `finalize` REPLACES the primitive's default override write with the
      // reparent-aware body below (world-position-preserving `moveNode` + local
      // transform writes + reorder + prune), run inside the primitive's single
      // atomic. await ensures the commit lands before maybeAbsorbAfterPlace reads
      // the updated graph — prevents post-gesture flicker.
      await gesture.commit('Move', (graph) => {
        graph.batchUpdate(() => {
          // 1. Materialize staged Alt-drag copies in their FINAL state. Newly
          // added Yjs nodes are not visible through SceneGraph's shadow until the
          // outer atomic closes, so their parent/transform/index must be authored
          // on the detached snapshots rather than patched after addNode.
          this.altDuplicate.materialize(graph, terminalPlacement);
          // 2. Reparent the primary node if the preview moved it to a new parent.
          if (
            stagedRootIds.length === 0 &&
            finalParentId !== originalParentId
          ) {
            state.moveNode(nodeId, finalParentId);
          }
          // 3. Write final transforms. Override x/y are WORLD; convert to LOCAL
          //    relative to each node's now-committed parent. The primary was
          //    reparented in step 1, so every node's current `parentId` IS its final
          //    parent — subtract that parent's world offset.
          for (const [id, override] of overrides) {
            if (stagedRootSet.has(id)) continue;
            const node = graph.getNode(id);
            if (!node) continue;
            const off = getParentWorldOffset(graph, node.parentId);
            // Override x/y (on the full transform) are WORLD; convert to LOCAL
            // relative to the now-committed parent before writing.
            const ovT = override.transform;
            const partial: Partial<{ x: number; y: number }> = {};
            if (ovT?.x !== undefined) partial.x = ovT.x - off.x;
            if (ovT?.y !== undefined) partial.y = ovT.y - off.y;
            if (
              node.parentId &&
              graph.getNode(node.parentId)?.components.children?.flexLayout &&
              ovT?.x !== undefined &&
              ovT?.y !== undefined
            ) {
              const { width, height } = node.components.transform;
              const center = mapAffinePoint(
                invertAffine(
                  autoLayoutWorldAffine(
                    this.context,
                    effectiveGraph,
                    node.parentId,
                  ),
                ),
                { x: ovT.x + width / 2, y: ovT.y + height / 2 },
              );
              partial.x = center.x - width / 2;
              partial.y = center.y - height / 2;
            }
            if (partial.x !== undefined || partial.y !== undefined) {
              state.updateComponent(id, 'transform', partial);
            }
          }
          // 4. Apply the recorded auto-layout reorder (if the parent still holds
          // exactly the recorded sibling set — guards against a stale order).
          if (reorderIntent) {
            const live = new Set(graph.getChildIdsLive(reorderIntent.parentId));
            if (
              live.size === reorderIntent.order.length &&
              reorderIntent.order.every((id) => live.has(id))
            ) {
              graph.reorderChildren(
                reorderIntent.parentId,
                reorderIntent.order,
              );
            }
          }
          // 5. The primary node left `originalParentId` — prune it if it can't
          //    exist empty (a group), cascading up. Same commit → one undo step.
          if (
            stagedRootIds.length === 0 &&
            finalParentId !== originalParentId
          ) {
            pruneEmptyAncestors(graph, originalParentId);
          }
          // 6. Placement absorption belongs to the same undoable gesture. Staged
          //    roots use plans captured from the final merged preview because the
          //    materialized nodes are not readable through the transaction shadow.
          for (const prepared of preparedAbsorptions) {
            applyPreparedSiblingReparent(graph, prepared);
          }
          if (stagedRootIds.length === 0) maybeAbsorbAfterPlace(graph, nodeId);
        });
      });
      if (stagedRootIds.length > 0) this.altDuplicate.markCommitted();
    } finally {
      state.tryReleaseLock(nodeId);
      this.cleanup();
    }
  }

  destroy(): void {
    this.dwell.cancel();
    this.cleanup();
  }

  /**
   * Reorder the primary node within its auto-layout parent via the owned overlay.
   * Computes the insertion index by visual line and sibling midpoint, then
   * writes a fractional index between the neighbours at that slot so
   * the renderer's merged child sort places the node there. Records the intended
   * full sibling order for the commit.
   */
  private reorderInAutoLayout(
    nodeId: string,
    worldX: number,
    worldY: number,
    parentId: string,
    graph: SceneGraphLike,
  ): void {
    const parent = graph.getNode(parentId);
    if (
      !parent ||
      !hasComponent(parent, 'children') ||
      !canInsertAutoLayoutChild(this.effectiveGraph(), parentId)
    )
      return;

    const entries = this.context.localScene.getEffectiveChildEntries(parentId);
    const siblings = entries.map((entry) => entry.id);

    // An Alt-drag stages a detached duplicate forest whose secondary roots keep
    // their own prepared fractional positions; only its primary is reordered.
    // Ordinary multi-drag, by contrast, is one contiguous preserved-order run.
    const selected = new Set(
      this.altDuplicate.stagedRootIds.length > 0
        ? [nodeId]
        : this.multiSelect.getAllDraggedIds(),
    );
    const flowIds = siblings.filter((id) => {
      const sibling = this.context.localScene.getEffectiveNode(id);
      return sibling ? isCurrentFlexFlowChild(sibling) : false;
    });
    const flowIdSet = new Set(flowIds);
    const draggedIds = flowIds.filter((id) => selected.has(id));
    const decision = chooseAutoLayoutInsertion(
      this.context,
      parentId,
      { x: worldX, y: worldY },
      selected,
    );
    if (!decision) return;
    const candidates = flowIds.filter((id) => !selected.has(id));
    const normalizedInsertAt = decision.flowSlot;
    const flowOrder = [...candidates];
    flowOrder.splice(normalizedInsertAt, 0, ...draggedIds);
    let flowCursor = 0;
    // Excluded siblings are structural anchors. Replace only the slots that
    // were occupied by flow children, retaining every absolute/hidden sibling
    // at its existing structural position.
    const enteringParent = this.moveState!.originalParentId !== parentId;
    const newOrder = enteringParent
      ? siblings.filter((id) => !draggedIds.includes(id))
      : siblings.map((id) =>
          flowIdSet.has(id) ? flowOrder[flowCursor++]! : id,
        );
    if (enteringParent) {
      // A new child inserts into the existing structural order. Its inherited
      // fractional index in the reparent overlay is not a placement decision.
      newOrder.splice(decision.structuralIndex, 0, ...draggedIds);
      // Even an identical overlay order must be replayed after real moveNode,
      // whose default insertion appends at commit time.
      this.moveState!.reorderIntent = { parentId, order: newOrder };
    }

    const publishSlot = (input: AutoLayoutCanvasInput | null) => {
      const segment = input && insertionSegment(input, decision.flowSlot);
      if (segment)
        publishAutoLayoutInsertion(this.context, {
          ...decision,
          structuralIndex: newOrder.indexOf(nodeId),
          segment,
        });
    };
    // Re-publish even when the structural order is already identical.
    if (newOrder.every((id, index) => siblings[index] === id)) {
      publishSlot(this.publishSiblingReflow(parentId, graph));
      return;
    }

    // Derive a fractional index that places the node between its new neighbours
    // in the renderer's merged child sort. Read the live committed indices of
    // the surrounding siblings.
    const indexOf = (id: string): string | null =>
      entries.find((entry) => entry.id === id)?.index ?? null;
    const structureOverlay =
      this.altDuplicate.overlayFor(nodeId) ?? this.moveState!.overlay;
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
        const draggedId = newOrder[index]!;
        const fractional = indexBetween(prevIndex, nextIndex);
        // Reparent claims own their insertion index separately from reorder
        // claims. Publish to the channel the merged child view actually reads.
        if (enteringParent && draggedIds.includes(draggedId)) {
          structureOverlay.reparent(draggedId, parentId, fractional);
        } else {
          structureOverlay.reorder(draggedId, fractional);
        }
        prevIndex = fractional;
      }
      start = end;
    }
    this.moveState!.reorderIntent = { parentId, order: newOrder };

    // Recompute the live sibling reflow against the now-updated merged order so
    // the displaced siblings shift to open a gap under the cursor.
    publishSlot(this.publishSiblingReflow(parentId, graph));
  }

  /**
   * Run the pure auto-layout pass over the frame's LocalScene-MERGED child order
   * (which already reflects the just-recorded reorder) and record each displaced
   * sibling's resolved flow position as a LOCAL (parent-relative) override.
   *
   * The DRAGGED node is intentionally excluded — it keeps its cursor-following
   * float override (built in `collectOverrides`) so it floats over the gap its
   * target slot opens.
   *
   * Zero graph mutation: the merged order is read-only (LocalScene), the layout
   * pass is pure, and the result is published only as presence. The frame's own
   * size is NOT overridden mid-drag — a hug frame's gap still shows via the
   * sibling shift, and resizing the frame would require a graph write the
   * read-only-core model forbids.
   */
  private publishSiblingReflow(
    parentId: string,
    graph: SceneGraphLike,
  ): AutoLayoutCanvasInput | null {
    const ms = this.moveState;
    if (!ms) return null;
    const frame = graph.getNode(parentId);
    if (!frame || !hasComponent(frame, 'children')) return null;

    // Project the merged (reorder-aware) order through the one current solver.
    const mergedEntries =
      this.context.localScene.getEffectiveChildEntries(parentId);
    const authored = createRuntimeFlexState(
      frame,
      mergedEntries.map((entry) => entry.node),
      { surface: 'drag-preview', revision: 'crystal-flex-1' },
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

    const reflow = new Map<string, { x: number; y: number }>();
    for (const [childId, result] of resolution.items) {
      // The dragged node floats under the cursor — never pin it to its flow slot.
      if (this.multiSelect.hasDraggedId(childId)) continue;
      reflow.set(childId, { x: result.x, y: result.y });
    }
    ms.siblingReflow = reflow;
    return {
      node: frame,
      worldAffine: autoLayoutWorldAffine(
        this.context,
        this.effectiveGraph(),
        parentId,
      ),
      items: mergedEntries
        .filter(({ node }) => isCurrentFlexFlowChild(node))
        .map(({ id, node }) => ({
          id,
          ...resolveTransformedFlowReservation(
            resolution.items.get(id) ?? node.components.transform,
          ),
        })),
      lineItemCounts: resolution.stats.lines.map((line) => line.itemCount),
    };
  }

  private setPreviewParent(parentId: string | null): void {
    publishAutoLayoutInsertion(this.context, null);
    const ms = this.moveState;
    if (!ms) return;
    const structureOverlay =
      this.altDuplicate.overlayFor(ms.nodeId) ?? ms.overlay;
    if (parentId === ms.originalParentId) {
      // Back to the committed parent — drop any reparent claim so the renderer
      // falls back to the real parent.
      structureOverlay.releaseReparent(ms.nodeId);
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
      structureOverlay.reparent(ms.nodeId, parentId);
    }
    ms.previewParentId = parentId;
  }

  private cleanup(): void {
    publishAutoLayoutInsertion(this.context, null);
    // Cancel the gesture FIRST — the primitive owns presence, so this nulls the
    // presence frame (and releases any of its own overrides). Idempotent after a
    // commit/cancel already ran on this gesture. The reparent + reorder claims
    // share the same owner capability, so the gesture terminal path also
    // releases NodeDrag's reparent and reorder claims.
    this.moveState?.gesture.cancel();
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    this.unsubKeyDown = undefined;
    this.unsubKeyUp = undefined;
    this.dropHighlight.set(null);
    this.snap.clearGuides();
    this.multiSelect.clear();
    this.altDuplicate.clear();
    this.cursor.end();
    this.moveState = null;
  }

  /**
   * Build the per-node translation overrides for the current target position. A
   * drag override carries the FULL transform component (see
   * {@link NodeComponentOverride}): the node's committed width/height/rotation
   * (unchanged by a translation) plus WORLD x/y (NOT parent-local). World x/y is
   * unambiguous across the preview-reparent — the body lives under the preview
   * parent while the graph still says the committed one, but world position
   * doesn't depend on which parent owns the node. The body backends convert world
   * → their own local frame; chrome reads it verbatim. Consumed by both
   * `publishPresence` and the pointerup commit (which converts x/y back to local
   * relative to the FINAL parent before writing the graph).
   */
  private collectOverrides(): Map<string, NodeComponentOverride> {
    const overrides = new Map<string, NodeComponentOverride>();
    const ms = this.moveState;
    if (!ms) return overrides;

    const graph = this.effectiveGraph();

    // Emit a full-transform translation override: committed transform (local
    // width/height/rotation) with WORLD x/y overlaid. Skips a vanished node.
    const setTranslation = (
      id: string,
      worldX: number,
      worldY: number,
    ): void => {
      const node = graph.getNode(id);
      if (!node) return;
      overrides.set(id, {
        transform: { ...node.components.transform, x: worldX, y: worldY },
      });
    };

    // Primary — the WORLD target.
    setTranslation(ms.nodeId, ms.lastTargetX, ms.lastTargetY);

    // Secondary selected nodes track the primary's world delta (they never reparent).
    const correctedDx = ms.lastTargetX - ms.nodeStartWorldX;
    const correctedDy = ms.lastTargetY - ms.nodeStartWorldY;
    for (const [id, startWorld] of this.multiSelect.getStartPositions()) {
      setTranslation(
        id,
        startWorld.x + correctedDx,
        startWorld.y + correctedDy,
      );
    }

    // Displaced-sibling reflow during an auto-layout reorder drag: resolved flow
    // positions are LOCAL to the reorder parent. Transport their centers through
    // its full affine to match the drag override contract. They never overwrite
    // the dragged node (excluded when built).
    for (const [id, pos] of ms.siblingReflow) {
      const node = graph.getNode(id);
      if (!node) continue;
      const { width, height } = node.components.transform;
      const center = mapAffinePoint(
        autoLayoutWorldAffine(this.context, graph, node.parentId!),
        { x: pos.x + width / 2, y: pos.y + height / 2 },
      );
      setTranslation(id, center.x - width / 2, center.y - height / 2);
    }
    return overrides;
  }

  /** Preview all current overrides as one coherent presence frame. */
  private publishPresence(): void {
    const ms = this.moveState;
    if (!ms) return;
    const overrides = this.collectOverrides();
    ms.gesture.previewBatch(
      [...overrides].map(([id, patch]) => ({ kind: 'node', id, patch })),
    );
  }

  /** Set up moveState + helpers for dragging a given node from a pointer position. */
  private beginDrag(nodeId: string, worldPoint: Point): void {
    const graph = this.context.state.getGraph();
    const effectiveGraph = this.effectiveGraph();
    const node = effectiveGraph.getNode(nodeId);
    if (!node) return;
    const worldPos = graph.getNode(nodeId)
      ? this.context.worldTransformCache.get(graph, nodeId)
      : getWorldTransform(effectiveGraph, nodeId);
    this.multiSelect.init(
      nodeId,
      worldPoint,
      this.context.state,
      effectiveGraph,
      worldPos,
    );
    const draggedIds = this.multiSelect.getAllDraggedIds();
    const excludeIds = new Set(this.multiSelect.getExcludedIds());
    const snap = this.snap.prepare(draggedIds, graph);

    // Arm the live-edit session. `overlay: 'presence'` forces the presence
    // backend (drag overrides carry WORLD coords the presence render path
    // converts) AND is what makes `begin(nodeIds)` seed the in-flight frame, so a
    // handle/label observer sees the gesture before the first pointermove.
    const overlay = this.context.localScene.forOwner(Symbol('node-drag'));
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'drag',
    });
    gesture.begin(draggedIds);

    const parentId = node?.parentId ?? null;
    this.moveState = {
      gesture,
      snap,
      overlay,
      nodeId,
      nodeStartWorldX: worldPos.x,
      nodeStartWorldY: worldPos.y,
      excludeIds,
      lastTargetX: worldPos.x,
      lastTargetY: worldPos.y,
      previewParentId: parentId,
      originalParentId: parentId,
      reorderIntent: null,
      siblingReflow: new Map(),
      lastWorldPoint: worldPoint,
      shiftHeld: false,
      snapBypass: false,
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

  /** Swap the dragged node mid-gesture (used after alt-drag duplication). */
  private swapDragTarget(newNodeId: string, worldPoint: Point): void {
    this.dropHighlight.set(null);
    // Cancel the outgoing gesture (clears its seeded presence frame + any
    // overrides on the original node) and drop any stale overlay claim before
    // re-arming a fresh gesture on the freshly duplicated copy.
    this.moveState?.gesture.cancel();
    this.beginDrag(newNodeId, worldPoint);
  }

  /** Resolve which node to drag and update selection. */
  private resolveDragTarget(
    e: PointerEvent,
    rawHitId: string,
    graph: ReturnType<SharedEngineContext['state']['getGraph']>,
    state: SharedEngineContext['state'],
  ): string | null {
    const selectedIds = selectedNodeIds(state.getSelection());

    // An already-selected node is grabbed as ITSELF rather than drilled into —
    // no press on a selected element resolves to something else. The interior of
    // a selected element is normally claimed before this by `SelectionHandler`'s
    // selection-box grab; what still arrives here is the reach OUTSIDE the drawn
    // shape that `hitTestGrab` forgives — the grab allowance, and the band a
    // visible stroke paints past the transform box.
    const nodeId: string | null = selectedIds.has(rawHitId)
      ? rawHitId
      : findClickTarget(graph, rawHitId, selectedIds);

    if (!nodeId) return null;

    if (e.shiftKey) {
      state.toggleSelect(nodeSceneTarget(nodeId));
    } else if (!selectedIds.has(nodeId)) {
      state.select([nodeSceneTarget(nodeId)]);
    }

    return graph.getNode(nodeId) ? nodeId : null;
  }
}
