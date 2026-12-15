/**
 * Translates pointer and key events into {@link DragSample}s for one
 * {@link CanvasNodeDragSession}; every gesture decision lives in that session.
 */
import type { Point } from '@repo/engine/geometry';
import { componentFieldTarget, resolveEditDecision } from '@repo/engine/nodes';
import { isTargetLockedOnCanvas } from '@repo/engine/scene';
import { normalizeCanvasModifiers, type ModifierState } from '@repo/shared';
import { projectSelectedTargets } from '../../../selection/projectSceneSelection';
import type { SharedEngineContext } from '../../../core/EnginePlugin';
import { drawnSceneRead } from '../../helpers/drawnSceneRead';
import type { CanvasInteraction } from '../../CanvasInteraction';
import { isModifierKeyEvent } from '../../../shortcuts/matching';
import type { NodeDragOrigin } from './NodeDragOrigin';
import {
  startCanvasNodeDrag,
  type CanvasNodeDragSession,
  type DragCancelCause,
  type DragSample,
  type NodeDragOutcome,
} from './CanvasNodeDragSession';

const MOVE_PROPERTY = componentFieldTarget('transform', ['x']);

/** One reading of the held keys, as the meanings a canvas gesture speaks in. */
function sampleAt(pointerWorld: Point, event: ModifierState): DragSample {
  return { pointerWorld, modifiers: normalizeCanvasModifiers(event) };
}

export class NodeDragInteraction implements CanvasInteraction {
  private readonly context: SharedEngineContext;
  private session: CanvasNodeDragSession | null = null;
  /** Last pointer position, re-sampled when only a modifier changes. */
  private pointerWorld: Point = { x: 0, y: 0 };
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /** True only after movement, not while a plain press is merely armed. */
  get isDragging(): boolean {
    return this.session?.isDragging ?? false;
  }

  /** Presses belong to `SelectionHandler`, which arms this via {@link beginDragFor}. */
  onPointerDown(
    _e: PointerEvent,
    _worldPoint: Point,
    _canvasRect: DOMRect,
  ): boolean {
    return false;
  }

  /**
   * Arm a move gesture; the single entry point for every grab surface (body,
   * selection box, container label). A release without movement is a click.
   */
  beginDragFor(origin: NodeDragOrigin): boolean {
    if (!this.canMoveSelection()) return false;
    this.pointerWorld = origin.anchorWorld;
    this.session = startCanvasNodeDrag(this.context, origin);

    // Subscribe to modifier keys for the gesture's lifetime so a press or
    // release re-samples from the same pointer position, with no move.
    this.unsubKeyDown = this.context.keyboard.onKeydown(this.onKeyChange);
    this.unsubKeyUp = this.context.keyboard.onKeyup(this.onKeyChange);
    return true;
  }

  /**
   * Canvas movement follows the same Engine property decision as every edit
   * path, plus the canvas lock rule: a layer selected from the Layers panel
   * that is locked, or inside a locked layer, is never moved from the canvas.
   */
  private canMoveSelection(): boolean {
    const selection = this.context.state.getSelection();
    const read = drawnSceneRead(this.context);
    const projection = projectSelectedTargets(selection, read);
    if (projection.contexts.length !== selection.targets.size) return false;
    if (
      projection.contexts.some(({ target }) =>
        isTargetLockedOnCanvas(read.graph, target),
      )
    )
      return false;
    return resolveEditDecision({
      property: MOVE_PROPERTY,
      targets: projection.contexts,
    }).enabled;
  }

  onPointerMove(
    e: PointerEvent,
    worldPoint: Point,
    _canvasRect: DOMRect,
  ): void {
    if (!this.session) return;
    this.pointerWorld = worldPoint;
    this.session.sample(sampleAt(worldPoint, e));
  }

  /**
   * Mid-gesture modifier change (Shift / Alt / Cmd / Ctrl press or release).
   * Keyed on the physical modifier KEY (press AND release) rather than held
   * state so a keyUP (where `e.shiftKey` is already false) is not missed.
   */
  private readonly onKeyChange = (e: KeyboardEvent): void => {
    if (!this.session) return;
    if (!isModifierKeyEvent(e)) return;
    this.session.sample(sampleAt(this.pointerWorld, e));
  };

  /** End the gesture and say what the release meant (click, drop, cancel). */
  async finish(e: PointerEvent): Promise<NodeDragOutcome> {
    const session = this.session;
    if (!session) {
      this.releaseKeys();
      return { kind: 'click' };
    }
    try {
      // No commit: the scene was never touched, so nothing needs undoing.
      if (e.type === 'pointercancel') {
        session.cancel('pointer-cancel');
        return { kind: 'cancelled', reason: 'pointer-cancel' };
      }
      return await session.finish();
    } finally {
      this.session = null;
      this.releaseKeys();
    }
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    await this.finish(e);
  }

  /**
   * Abandon the gesture with the input layer's cause. A session whose commit is
   * already in flight ignores this; the commit's own `finally` cleans up.
   */
  cancel(cause: DragCancelCause): void {
    this.session?.cancel(cause);
    this.session = null;
    this.releaseKeys();
  }

  /** Teardown. A gesture still holding the pointer is abandoned outright. */
  destroy(): void {
    this.cancel('destroy');
  }

  private releaseKeys(): void {
    this.unsubKeyDown?.();
    this.unsubKeyUp?.();
    this.unsubKeyDown = undefined;
    this.unsubKeyUp = undefined;
  }
}
