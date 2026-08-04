import { screenToWorld, type Point } from '@repo/engine/geometry';
import { findClickTarget } from '@repo/engine/scene';
import { hasComponent, isTextEditable } from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../InteractionLayer';
import type { CanvasInteraction } from '../CanvasInteraction';
import { PathEditInteraction } from '../gestures/PathEditInteraction';
import { CornerRadiusInteraction } from '../gestures/CornerRadiusInteraction';
import { TransformInteraction } from '../gestures/TransformInteraction';
import { NodeDragInteraction } from '../gestures/NodeDragInteraction/_NodeDragInteraction';
import { MarqueeInteraction, type MarqueeState } from '../gestures/MarqueeInteraction';
import { hitTestGrab } from '../helpers/hitTestGrab';
import { DOUBLE_CLICK_THRESHOLD, MIN_DRAG_THRESHOLD } from '../../config';

/**
 * SelectionHandler — selection input dispatch.
 *
 * Shift / Alt state machine for hit-node interactions:
 * - alt-click   → select(rawHitId), drill past component-set wrappers
 *                 (single-step, identical to double-click but on a single
 *                 click with alt held)
 * - shift-click → defer toggle to pointerup
 * - shift-drag on an already-selected node → drag that node with Shift
 *                                             modifier semantics
 * - shift-drag on an unselected hit → start MarqueeInteraction with current
 *                                      selection preserved as previousSelection
 * - pointercancel → clear pending state without firing toggle or marquee
 */
export class SelectionHandler extends BaseInputHandler {
  readonly name = 'selection';
  readonly priority = 50;
  private interactions: CanvasInteraction[] = [];
  private activeInteraction: CanvasInteraction | null = null;
  private transformInteraction!: TransformInteraction;
  private marqueeInteraction!: MarqueeInteraction;
  private nodeDrag!: NodeDragInteraction;
  private lastPointerDownTime = 0;
  private lastPointerDownNodeId: string | null = null;
  private clickCount = 0;

  /** Set on shift-click over a hit node; consumed on pointerup or pointermove past the drag threshold. */
  private pendingShiftToggleId: string | null = null;
  private pendingShiftStartPoint: Point | null = null;
  /** The already-selected node to drag if a pending Shift-click becomes a gesture. */
  private pendingShiftDragTargetId: string | null = null;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'select' || mode === 'pathEdit'; }

  init(context: SharedEngineContext): void {
    super.init(context);
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(context);
    this.nodeDrag = new NodeDragInteraction(context);
    this.interactions = [
      new PathEditInteraction(context),
      new CornerRadiusInteraction(context),
      this.transformInteraction,
      this.nodeDrag,
      this.marqueeInteraction,
    ];
  }

  canHandle(event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return event.button === 0;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);

    const textEditing = this.context.textEditing;
    const editingState = this.context.state.getEditingState();

    // 1. Label hit (screen-space) — clicking a container's name label always
    //    selects that container, regardless of drill scope. This is the only
    //    way to select a top-level frame or any section (their bodies are
    //    label-only).
    const labels = this.context.getPlugin<{ hitTestLabel(x: number, y: number): string | null }>('containerLabels');
    const labelHitId = labels?.hitTestLabel(canvasX, canvasY) ?? null;

    // 2. Body grab resolver (world-space, deepest visible). Every element's hit
    //    region is widened by GRAB_HIT_PADDING so anything is easy to grab; the
    //    current selection is passed so an already-selected slice is grabbable
    //    from its interior instead of falling through to the node underneath.
    const graph = this.context.state.getGraph();
    const { selectedIds } = this.context.state.getSelection();
    const rawHitId = hitTestGrab(graph, worldPoint, viewport, this.context.spatialIndex, selectedIds);

    // 3. Label hit short-circuits drill: clicking a container's name label
    //    selects that container directly. The only way to select a top-level
    //    frame or a section is via its label (their bodies are label-only).
    //    Shift-label-click defers to pointerup for the toggle path.
    if (labelHitId) {
      if (event.shiftKey) {
        this.pendingShiftToggleId = labelHitId;
        this.pendingShiftStartPoint = worldPoint;
        this.pendingShiftDragTargetId = selectedIds.has(labelHitId) ? labelHitId : null;
        return;
      }
      this.context.state.select([labelHitId]);
      this.lastPointerDownTime = Date.now();
      this.lastPointerDownNodeId = labelHitId;
      this.clickCount = 1;
      // A container's name label is a GRAB SURFACE for its node: it is painted
      // ABOVE the body (outside the hit-test), so arm the move gesture on it
      // directly through the same primitive the body hit funnels into. A plain
      // click stays a pure select (a zero-move drag commits nothing); a drag
      // moves the container — label and body share one drag path.
      if (this.context.state.getActiveTool().activeTool === 'move') {
        this.nodeDrag.beginDragFor(event, labelHitId, worldPoint);
        this.activeInteraction = this.nodeDrag;
      }
      return;
    }

    // 4. Step-by-step drill: walk up the body hit to the first ancestor whose
    //    parent is "open" (in the selection, or a top-level frame/section).
    const hitNodeId = rawHitId ? findClickTarget(graph, rawHitId, selectedIds) : null;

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
    // container itself" escape hatch (also reachable via the label).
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
      this.pendingShiftDragTargetId = selectedIds.has(hitNodeId) ? hitNodeId : null;
      return;
    }

    // Click outside edited node — exit editing.
    // Clicks inside the edited node are handled natively by the PM EditorView
    // overlay (the product text-editor feature). No call into a renderer-side
    // text-editing manager — that was the pre-refactor architecture; PM now
    // owns the text-editing surface.
    if (editingState.nodeId && hitNodeId !== editingState.nodeId) {
      textEditing?.exitEditing();
    }

    // If already editing this node, let the PM EditorView overlay handle the click natively.
    if (editingState.nodeId && hitNodeId === editingState.nodeId) {
      return;
    }

    // Double-click: select the inner node (enters component) + handle text/path editing
    if (this.clickCount === 2 && hitNodeId) {
      this.context.state.select([hitNodeId]);

      const node = graph.getNode(hitNodeId);
      if (isTextEditable(node) && textEditing) {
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

    // Pending shift-click on a hit node: if the pointer moves past the drag
    // threshold, cancel the toggle. An already-selected node becomes a
    // Shift-modified node drag; an unselected hit becomes marquee-extend with
    // the current selection preserved as previousSelection. Text-drag inside a
    // text node is handled by PM natively in the editor overlay.
    if (this.pendingShiftToggleId !== null && this.pendingShiftStartPoint !== null) {
      const dx = worldPoint.x - this.pendingShiftStartPoint.x;
      const dy = worldPoint.y - this.pendingShiftStartPoint.y;
      if (Math.hypot(dx, dy) > MIN_DRAG_THRESHOLD) {
        const startPoint = this.pendingShiftStartPoint;
        const dragTargetId = this.pendingShiftDragTargetId;
        this.clearPendingShiftState();

        if (dragTargetId !== null) {
          this.activeInteraction = this.nodeDrag;
          this.nodeDrag.beginDragFor(event, dragTargetId, startPoint);
          this.nodeDrag.onPointerMove(event, worldPoint, canvasRect);
          return;
        }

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

    // 2. Engine hit-test (world-space, deepest visible) → step-by-step drill.
    //    Hover follows what would actually be selected by a single click:
    //    walk up to the first ancestor whose parent is "open" (selected, or a
    //    top-level frame/section).
    const { selectedIds } = state.getSelection();
    const rawId = hitTestGrab(graph, worldPoint, state.getViewport(), this.context.spatialIndex, selectedIds);
    const next = rawId ? findClickTarget(graph, rawId, selectedIds) : null;
    if (state.getSelection().hoveredId !== next) state.setHovered(next);
  }

  onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): void | Promise<void> {
    // Resolve any deferred shift-click. pointercancel always clears without
    // toggling; pointerup commits the toggle. Text-drag end is handled by
    // PM natively in the editor overlay; no isDraggingText branch here.
    if (this.pendingShiftToggleId !== null) {
      const pendingId = this.pendingShiftToggleId;
      this.clearPendingShiftState();
      if (event.type !== 'pointercancel') {
        this.context.state.toggleSelect(pendingId);
      }
      return;
    }

    const interaction = this.activeInteraction;
    this.activeInteraction = null;
    return interaction?.onPointerUp(event);
  }

  onEscape({ pointerEvent }: EscapeContext): EscapeResolution {
    if (this.pendingShiftToggleId !== null) {
      this.clearPendingShiftState();
      return { handled: true, releasePointer: true };
    }
    if (this.activeInteraction === this.marqueeInteraction) {
      return { handled: true, releasePointer: false };
    }
    const interaction = this.activeInteraction;
    this.activeInteraction = null;
    if (!interaction) return { handled: false, releasePointer: false };
    return {
      handled: true,
      releasePointer: true,
      task: Promise.resolve(interaction.onPointerUp(pointerEvent)),
    };
  }

  private clearPendingShiftState(): void {
    this.pendingShiftToggleId = null;
    this.pendingShiftStartPoint = null;
    this.pendingShiftDragTargetId = null;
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
