/**
 * The canvas drag as the input layer sees it: a `CanvasInteraction` that turns
 * pointer and key events into {@link DragSample}s and hands them to one
 * {@link CanvasNodeDragSession}.
 *
 * EVERYTHING THE GESTURE DECIDES IS BEHIND THAT SESSION — the drag threshold,
 * the axis lock, snapping, the dwell that reparents into a frame, auto-layout
 * reorder and its sibling reflow, the terminal placement, and the single
 * labeled commit. What is left here is the translation, and translation only:
 * which DOM event carries which reading, where the pointer last was so a
 * modifier pressed without moving it can be re-read from the same place, and
 * the arming gate that asks whether this selection may be moved at all.
 *
 * The split is what lets the gesture be stated as VALUES. A sample is a
 * complete reading rather than a delta, so "Shift pressed mid-drag" is the next
 * sample at the unchanged position instead of a second code path; and the
 * release answers with a {@link NodeDragOutcome} rather than leaving the caller
 * to re-measure the pointer and decide for itself whether that was a click.
 */
import type { Point } from '@repo/engine/geometry';
import { componentFieldTarget, resolveEditDecision } from '@repo/engine/nodes';
import { normalizeCanvasModifiers, type ModifierState } from '@repo/shared';
import {
  resolvedTargetContexts,
  resolveSelectedTargets,
} from '../../../selection/projectSceneSelection';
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
  /**
   * Where the pointer last was. A modifier press or release moves nothing, so
   * the sample it produces has to be read from here — that is what makes the
   * axis lock engage the instant the key goes down.
   */
  private pointerWorld: Point = { x: 0, y: 0 };
  private unsubKeyDown?: () => void;
  private unsubKeyUp?: () => void;

  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /**
   * THIS GESTURE NO LONGER CLAIMS PRESSES. Which element a press is on, and
   * what it selects, is `SelectionHandler`'s single answer; this module is
   * armed with the result through {@link beginDragFor}. It stays a
   * `CanvasInteraction` because the layer still routes moves, releases and
   * teardown through it — it simply has nothing to say about a pointerdown.
   */
  onPointerDown(
    _e: PointerEvent,
    _worldPoint: Point,
    _canvasRect: DOMRect,
  ): boolean {
    return false;
  }

  /**
   * Arm a move gesture from a resolved {@link NodeDragOrigin}. The single entry
   * point every grab surface funnels through — the body hit, the selection
   * box's interior, a pending Shift press that became a gesture, and surfaces
   * painted OUTSIDE the node body (so they can't be hit-tested) such as a
   * container's name LABEL sitting above the frame. A release with no movement
   * stays a pure select: the session answers `{ kind: 'click' }` and writes
   * nothing.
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
   * state so a keyUP — where `e.shiftKey` is already false — is not missed.
   */
  private readonly onKeyChange = (e: KeyboardEvent): void => {
    if (!this.session) return;
    if (!isModifierKeyEvent(e)) return;
    this.session.sample(sampleAt(this.pointerWorld, e));
  };

  /**
   * End the gesture and say what the release MEANT.
   *
   * The answer belongs here because the session is the only thing that knows
   * whether the pointer ever travelled; a caller measuring that for itself
   * would be a second answer to the same question, agreeing with this one only
   * until someone retunes the threshold.
   */
  async finish(e: PointerEvent): Promise<NodeDragOutcome> {
    const session = this.session;
    if (!session) {
      this.releaseKeys();
      return { kind: 'click' };
    }
    try {
      // pointercancel — clear overlays, no commit. Nothing lands in the undo
      // stack; the scene was never touched, so it snaps back automatically.
      if (e.type === 'pointercancel') {
        session.cancel('pointer-cancel');
        return { kind: 'cancelled', reason: 'pointer-cancel' };
      }
      return await session.finish({ cause: 'pointer-up' });
    } finally {
      this.session = null;
      this.releaseKeys();
    }
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    await this.finish(e);
  }

  /**
   * Abandon the gesture, naming the cause the input layer gave.
   *
   * The cause is not decoration: a drag holds a live preview and, under Option,
   * a whole projected duplicate forest, and `SelectionHandler` reports which of
   * the layer's cancellations ended it so the reason survives into the outcome
   * instead of being flattened into a synthetic pointercancel.
   *
   * A gesture whose TERMINAL is already in flight is left alone: `cancel`
   * refuses a session that has taken its terminal, so nothing here can null the
   * presence frame or drop the overlay claims out from under a commit that is
   * still awaiting. The commit's own `finally` releases all of it a moment
   * later, on the same path a normal release takes.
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
