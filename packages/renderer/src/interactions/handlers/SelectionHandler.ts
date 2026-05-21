import { screenToWorld, screenDistanceToWorld, getNodeVisualBounds, type Point } from '@repo/engine/geometry';
import { hitTest } from '@repo/engine/scene';
import { getEditingConfig, hasComponent, getHoverBehavior } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import type { CanvasInteraction } from '../CanvasInteraction';
import { PathEditInteraction } from '../gestures/PathEditInteraction';
import { CornerRadiusInteraction } from '../gestures/CornerRadiusInteraction';
import { TransformInteraction } from '../gestures/TransformInteraction';
import { NodeDragInteraction } from '../gestures/NodeDragInteraction/_NodeDragInteraction';
import { MarqueeInteraction, type MarqueeState } from '../gestures/MarqueeInteraction';
import { DOUBLE_CLICK_THRESHOLD, MIN_DRAG_THRESHOLD, SLICE_OUTLINE_HIT_PX } from '../../config';

/**
 * SelectionHandler — selection input dispatch.
 *
 * Shift / Alt state machine for hit-node interactions:
 * - alt-click   → select(rawHitId), drill past component-set wrappers
 *                 (single-step, identical to double-click but on a single
 *                 click with alt held)
 * - shift-click → defer toggle to pointerup so a drag past
 *                 MIN_DRAG_THRESHOLD can transition into marquee-extend
 *                 instead of firing the toggle
 * - shift-drag (over hit) → start MarqueeInteraction with current selection
 *                           preserved as previousSelection (the toggle is
 *                           cancelled)
 * - pointercancel → clear pending state without firing toggle or marquee
 */
export class SelectionHandler extends BaseInputHandler {
  readonly name = 'selection';
  readonly priority = 50;
  private interactions: CanvasInteraction[] = [];
  private activeInteraction: CanvasInteraction | null = null;
  private transformInteraction!: TransformInteraction;
  private marqueeInteraction!: MarqueeInteraction;
  private lastPointerDownTime = 0;
  private lastPointerDownNodeId: string | null = null;
  private clickCount = 0;
  private isDraggingText = false;

  /** Set on shift-click over a hit node; consumed on pointerup (toggle) or pointermove past threshold (→ marquee). */
  private pendingShiftToggleId: string | null = null;
  private pendingShiftStartPoint: Point | null = null;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'select' || mode === 'pathEdit'; }

  init(context: EngineContext): void {
    super.init(context);
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(context);
    this.interactions = [
      new PathEditInteraction(context),
      new CornerRadiusInteraction(context),
      this.transformInteraction,
      new NodeDragInteraction(context),
      this.marqueeInteraction,
    ];
  }

  canHandle(event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return event.button === 0;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    const textEditing = this.context.textEditing;
    const editingState = this.context.state.getEditingState();

    // Hit test — raw hit is deepest node. We drill by default: a hit that
    // lands on a container (any node with children) is treated as an
    // empty-space hit, so the user enters the container's contents on first
    // click instead of selecting the container itself. To select a container
    // directly, use alt-click or the layers panel.
    //
    // Pass the current selection as `fullHitIds` so an already-selected slice
    // counts as fully hittable: a click anywhere inside its bounds keeps it
    // selected (and lets NodeDragInteraction grab it for a move) instead of
    // falling through to the underlying node.
    const graph = this.context.state.getGraph();
    const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, viewport);
    const { selectedIds } = this.context.state.getSelection();
    const rawHitId = hitTest(
      graph,
      worldPoint,
      (id) => getNodeVisualBounds(graph, id),
      sliceTolerance,
      selectedIds,
    );
    const hitNodeId = (rawHitId && graph.getChildIds(rawHitId).length > 0) ? null : rawHitId;

    // Track click count for double/triple click on the effective hit.
    const now = Date.now();
    if (hitNodeId && hitNodeId === this.lastPointerDownNodeId && now - this.lastPointerDownTime < DOUBLE_CLICK_THRESHOLD) {
      this.clickCount++;
    } else {
      this.clickCount = 1;
    }
    this.lastPointerDownTime = now;
    this.lastPointerDownNodeId = hitNodeId;

    // Alt-click bypasses the drill gate: selects whatever the raw hit was,
    // including containers with children. This is the explicit "select this
    // container itself" escape hatch.
    if (event.altKey && rawHitId && this.clickCount === 1) {
      this.context.state.select([rawHitId]);
      return;
    }

    // Shift-click on a hit node → defer toggle until pointerup. If the pointer
    // moves past MIN_DRAG_THRESHOLD before that, we hand off to the marquee
    // interaction with the current selection as previousSelection (shift-drag
    // marquee-extend) and the toggle is cancelled.
    if (event.shiftKey && hitNodeId && this.clickCount === 1) {
      this.pendingShiftToggleId = hitNodeId;
      this.pendingShiftStartPoint = worldPoint;
      return;
    }

    // If click is inside the currently-edited text node
    if (editingState.nodeId && hitNodeId === editingState.nodeId && textEditing) {
      event.preventDefault();
      if (this.clickCount === 3) {
        textEditing.handleTripleClick(worldPoint.x, worldPoint.y);
      } else if (this.clickCount === 2) {
        textEditing.handleDoubleClickWord(worldPoint.x, worldPoint.y);
      } else {
        textEditing.handlePointerDown(worldPoint.x, worldPoint.y);
        this.isDraggingText = true;
      }
      return;
    }

    // Click outside edited node — exit editing
    if (editingState.nodeId && hitNodeId !== editingState.nodeId) {
      textEditing?.exitEditing();
    }

    // Double-click: select the inner node (enters component) + handle text/path editing
    if (this.clickCount === 2 && hitNodeId) {
      this.context.state.select([hitNodeId]);

      const node = graph.getNode(hitNodeId);
      if (node && getEditingConfig(node).textEditable && textEditing) {
        textEditing.enterEditing(hitNodeId);
        return;
      }
      if (node && hasComponent(node, 'path')) {
        this.context.state.setEditingPathId(hitNodeId);
        return;
      }
    }

    // Default behavior: delegate to existing interactions
    for (const interaction of this.interactions) {
      if (interaction.onPointerDown(event, worldPoint, canvasRect)) {
        this.activeInteraction = interaction;
        return;
      }
    }
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);

    if (this.isDraggingText) {
      this.context.textEditing?.handlePointerDrag(worldPoint.x, worldPoint.y);
      return;
    }

    // Pending shift-click on a hit node: if the pointer moves past the drag
    // threshold, cancel the toggle and hand off to MarqueeInteraction so the
    // current selection is preserved as previousSelection (shift-drag marquee
    // extends rather than replacing).
    if (this.pendingShiftToggleId !== null && this.pendingShiftStartPoint !== null) {
      const dx = worldPoint.x - this.pendingShiftStartPoint.x;
      const dy = worldPoint.y - this.pendingShiftStartPoint.y;
      if (Math.hypot(dx, dy) > MIN_DRAG_THRESHOLD) {
        const startPoint = this.pendingShiftStartPoint;
        this.pendingShiftToggleId = null;
        this.pendingShiftStartPoint = null;
        this.activeInteraction = this.marqueeInteraction;
        this.marqueeInteraction.onPointerDown(event, startPoint, canvasRect);
        this.marqueeInteraction.onPointerMove(event, worldPoint, canvasRect);
        return;
      }
      return;
    }

    // Hover update — runs alongside gesture dispatch. Suppressed only during
    // marquee (cursor is "selecting empty space", not pointing at anything).
    const isMarquee = this.activeInteraction === this.marqueeInteraction;
    if (isMarquee) {
      if (this.context.state.getSelection().hoveredId !== null) {
        this.context.state.setHovered(null);
      }
    } else {
      this.updateHover(canvasX, canvasY, worldPoint);
    }

    if (this.activeInteraction) {
      this.activeInteraction.onPointerMove(event, worldPoint, canvasRect);
      return;
    }
    for (const interaction of this.interactions) {
      interaction.onHover?.(event, canvasRect);
    }
  }

  private updateHover(canvasX: number, canvasY: number, worldPoint: { x: number; y: number }): void {
    const state = this.context.state;

    // Skip hover entirely when the user is in a non-move tool — creation,
    // pen, pencil all have their own preview UX. Reads activeTool through
    // CanvasStateProvider so the renderer doesn't depend on the web tool store.
    if (state.getActiveTool().activeTool !== 'move') {
      if (state.getSelection().hoveredId !== null) state.setHovered(null);
      return;
    }

    const graph = state.getGraph();

    // 1. Label hit (screen-space) — priority over body hit. Lets the user grab
    //    a parent frame / section by its name even when hovering over a child.
    const labels = this.context.getPlugin<{ hitTestLabel(x: number, y: number): string | null }>('containerLabels');
    const labelId = labels?.hitTestLabel(canvasX, canvasY) ?? null;
    if (labelId) {
      if (state.getSelection().hoveredId !== labelId) state.setHovered(labelId);
      return;
    }

    // 2. Engine hit-test (world-space, deepest visible) — matches the click's
    //    drill-by-default semantics: hover follows what would actually be
    //    selected by a single click.
    const { selectedIds } = state.getSelection();
    const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, state.getViewport());
    const rawId = hitTest(
      graph,
      worldPoint,
      (id) => getNodeVisualBounds(graph, id),
      sliceTolerance,
      selectedIds,
    );
    if (!rawId) {
      if (state.getSelection().hoveredId !== null) state.setHovered(null);
      return;
    }

    // 3. Apply hoverBehavior — body of a label-only container is "see-through"
    //    for hover (only its label triggers). This also matches the click
    //    drill: a frame-with-children body click clears selection, and its
    //    body hover is suppressed too.
    const node = graph.getNode(rawId);
    if (!node) { state.setHovered(null); return; }
    const behavior = getHoverBehavior(graph, node);
    const next = behavior === 'label-only' ? null : rawId;
    if (state.getSelection().hoveredId !== next) state.setHovered(next);
  }

  onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (this.isDraggingText) {
      this.context.textEditing?.handlePointerUp();
      this.isDraggingText = false;
      return;
    }

    // Resolve any deferred shift-click. pointercancel always clears without
    // toggling; pointerup commits the toggle.
    if (this.pendingShiftToggleId !== null) {
      const pendingId = this.pendingShiftToggleId;
      this.pendingShiftToggleId = null;
      this.pendingShiftStartPoint = null;
      if (event.type !== 'pointercancel') {
        this.context.state.toggleSelect(pendingId);
      }
      return;
    }

    this.activeInteraction?.onPointerUp(event);
    this.activeInteraction = null;
  }

  get marquee(): MarqueeState | null {
    return this.marqueeInteraction?.getState() ?? null;
  }

  get isTransforming(): boolean {
    return this.transformInteraction?.isActive ?? false;
  }

  destroy(): void {
    this.interactions.forEach((i) => i.destroy());
    this.activeInteraction = null;
  }
}
