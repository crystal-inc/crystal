import { screenToWorld, screenDistanceToWorld, getNodeVisualBounds } from '@repo/engine/geometry';
import { hitTest, resolveComponentHitTarget } from '@repo/engine/scene';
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
import { DOUBLE_CLICK_THRESHOLD, SLICE_OUTLINE_HIT_PX } from '../../config';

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

    // Hit test — raw hit is deepest node, resolved bubbles up to ComponentSet.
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
    const resolvedHitId = rawHitId ? resolveComponentHitTarget(graph, rawHitId) : null;

    // Track click count for double/triple click (based on resolved ID for consistency)
    const now = Date.now();
    if (resolvedHitId && resolvedHitId === this.lastPointerDownNodeId && now - this.lastPointerDownTime < DOUBLE_CLICK_THRESHOLD) {
      this.clickCount++;
    } else {
      this.clickCount = 1;
    }
    this.lastPointerDownTime = now;
    this.lastPointerDownNodeId = resolvedHitId;

    // Single click → bubble up to ComponentSet. Double click → raw hit (enter component).
    const hitNodeId = this.clickCount >= 2 ? rawHitId : resolvedHitId;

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
    const nodeSync = this.context.getPlugin<{ hitTestLabel(x: number, y: number): string | null }>('nodeSync');
    const labelId = nodeSync?.hitTestLabel(canvasX, canvasY) ?? null;
    if (labelId) {
      if (state.getSelection().hoveredId !== labelId) state.setHovered(labelId);
      return;
    }

    // 2. Engine hit-test (world-space, deepest visible)
    const { selectedIds } = state.getSelection();
    const sliceTolerance = screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, state.getViewport());
    const rawId = hitTest(
      graph,
      worldPoint,
      (id) => getNodeVisualBounds(graph, id),
      sliceTolerance,
      selectedIds,
    );
    const resolvedId = rawId ? resolveComponentHitTarget(graph, rawId) : null;
    if (!resolvedId) {
      if (state.getSelection().hoveredId !== null) state.setHovered(null);
      return;
    }

    // 3. Apply hoverBehavior — body of a label-only container is "see-through"
    //    for hover (only its label triggers).
    const node = graph.getNode(resolvedId);
    if (!node) { state.setHovered(null); return; }
    const behavior = getHoverBehavior(graph, node);
    const next = behavior === 'label-only' ? null : resolvedId;
    if (state.getSelection().hoveredId !== next) state.setHovered(next);
  }

  onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): void {
    if (this.isDraggingText) {
      this.context.textEditing?.handlePointerUp();
      this.isDraggingText = false;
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
