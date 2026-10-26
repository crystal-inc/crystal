import type { CursorManager } from '../../systems/CursorManager';
import {
  invertAffine,
  mapAffinePoint,
  type Affine2D,
  type Point,
} from '@repo/engine/geometry';
import { componentFieldTarget } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import { sceneTargetKey } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import {
  resolveAutoLayoutCanvasState,
  type AutoLayoutCanvasHit,
  type AutoLayoutCanvasState,
} from '../../render-core/chrome/autoLayoutCanvasState';
import { resizeCursorValue } from '../cursors';
import {
  LayoutLiveEditSession,
  SceneGeometryProjection,
} from '../../systems/SceneGeometryProjection';
import type { CanvasInteraction } from '../CanvasInteraction';
import { AutoLayoutValueInput } from './AutoLayoutValueInput';

type Side = 'top' | 'right' | 'bottom' | 'left';
const opposite: Record<Side, Side> = {
  top: 'bottom',
  right: 'left',
  bottom: 'top',
  left: 'right',
};
const bindings = {
  top: 'paddingTop',
  right: 'paddingRight',
  bottom: 'paddingBottom',
  left: 'paddingLeft',
} as const;

/** Same leaf writes, normalization and binding removal as the properties panel. */
export function spacingIntents(
  hit: AutoLayoutCanvasHit,
  value: number,
  modifiers: SpacingModifiers,
): LayoutEditIntent[] {
  if (!Number.isFinite(value) || hit.handle.value === 'Auto') return [];
  const { target, handle } = hit;
  if ('side' in handle) {
    const sides: Side[] = modifiers.altKey
      ? modifiers.shiftKey
        ? ['top', 'right', 'bottom', 'left']
        : [handle.side, opposite[handle.side]]
      : [handle.side];
    return sides.flatMap((side): LayoutEditIntent[] => [
      createSetPropertyIntent(
        target,
        componentFieldTarget('children', [
          'flexLayout',
          'padding',
          side,
        ] as const),
        Math.max(0, value),
      ),
      {
        kind: 'clear-binding',
        target,
        binding: { kind: 'layout', field: bindings[side] },
      },
    ]);
  }
  const rounded =
    Math.abs(value) === 0.005 ? 0 : Number.parseFloat(value.toFixed(2));
  const gap = Object.is(rounded, -0) ? 0 : rounded;
  return [
    handle.axis === 'main'
      ? createSetPropertyIntent(
          target,
          componentFieldTarget('children', [
            'flexLayout',
            'distribution',
            'gap',
          ] as const),
          gap,
        )
      : createSetPropertyIntent(
          target,
          componentFieldTarget('children', [
            'flexLayout',
            'counterAxis',
            'gap',
          ] as const),
          gap,
        ),
    {
      kind: 'clear-binding',
      target,
      binding: {
        kind: 'layout',
        field: handle.axis === 'main' ? 'gap' : 'counterAxisSpacing',
      },
    },
  ];
}

type SpacingModifiers = { altKey: boolean; shiftKey: boolean };

/** Whether dragging this knob edits along the frame's local x axis. */
function dragsHorizontally(
  state: AutoLayoutCanvasState,
  handle: AutoLayoutCanvasHit['handle'],
): boolean {
  return 'side' in handle
    ? handle.side === 'left' || handle.side === 'right'
    : handle.axis === 'counter'
      ? false
      : state.direction === 'horizontal';
}

/** The resize cursor along the local axis this knob travels, turned with the frame. */
function spacingCursor(state: AutoLayoutCanvasState, hit: AutoLayoutCanvasHit) {
  const { a, b, c, d } = state.worldAffine;
  return dragsHorizontally(state, hit.handle)
    ? resizeCursorValue(Math.atan2(b, a))
    : resizeCursorValue(Math.atan2(d, c));
}

interface SpacingGesture {
  hit: AutoLayoutCanvasHit;
  /** Held at the press; a click's inline value edits the same sides. */
  modifiers: SpacingModifiers;
  session: LayoutLiveEditSession;
  inverse: Affine2D;
  start: Point;
  lastPoint: Point;
  screenStart: Point;
  horizontal: boolean;
  deltaSign: 1 | -1;
  moved: boolean;
}

export class AutoLayoutSpacingInteraction implements CanvasInteraction {
  private gesture: SpacingGesture | null = null;
  private input: AutoLayoutValueInput | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeKeyDown: (() => void) | null = null;
  private unsubscribeKeyUp: (() => void) | null = null;
  private cursorSet = false;
  private readonly onModifierChange = (event: KeyboardEvent): void => {
    if (event.key !== 'Alt' && event.key !== 'Shift') return;
    if (this.gesture?.moved && !this.input)
      this.previewDrag(this.gesture.lastPoint, event);
  };
  private readonly context: SharedEngineContext;
  private readonly trackInputCommit: (task: Promise<void>) => void;
  constructor(
    context: SharedEngineContext,
    trackInputCommit: (task: Promise<void>) => void,
  ) {
    this.context = context;
    this.trackInputCommit = trackInputCommit;
  }

  get activeHit(): AutoLayoutCanvasHit | null {
    return this.gesture?.hit ?? null;
  }

  onPointerDown(
    event: PointerEvent,
    point: Point,
    _canvasRect: DOMRect,
    picked?: AutoLayoutCanvasHit,
  ): boolean {
    this.settleInput();
    this.cancel();
    const state = resolveAutoLayoutCanvasState(this.context, point);
    const hit = state?.editHit;
    if (!state || !hit || hit.handle.value === 'Auto') return false;
    if (
      picked &&
      (sceneTargetKey(picked.target) !== sceneTargetKey(hit.target) ||
        picked.handle.id !== hit.handle.id)
    )
      return false;
    return this.beginResolvedPointerDown(event, point, state);
  }

  onResolvedPointerDown(
    event: PointerEvent,
    point: Point,
    state: AutoLayoutCanvasState,
  ): boolean {
    this.settleInput();
    this.cancel();
    return this.beginResolvedPointerDown(event, point, state);
  }

  private beginResolvedPointerDown(
    event: PointerEvent,
    point: Point,
    state: AutoLayoutCanvasState,
  ): boolean {
    const hit = state.editHit;
    if (!hit || hit.handle.value === 'Auto') return false;
    let inverse: Affine2D;
    try {
      inverse = invertAffine(state.worldAffine);
    } catch {
      return false;
    }
    const session = new LayoutLiveEditSession({
      state: this.context.state,
      localScene: this.context.localScene,
      presence: this.context.presence,
      previewMode: 'replace',
      projection: new SceneGeometryProjection({
        getTextLayoutMetrics: this.context.getTextLayoutMetricsProvider,
      }),
    });
    session.begin();
    const horizontal = dragsHorizontally(state, hit.handle);
    // Approved UX: top/left +delta grows padding in every sizing mode.
    // Right/bottom +delta shrinks padding under Fixed, grows it under Hug.
    // Knobs follow the cursor; Fixed keeps its size, Hug grows with padding.
    const reversePadding =
      'side' in hit.handle &&
      (hit.handle.side === 'right' || hit.handle.side === 'bottom') &&
      state.sizing[horizontal ? 'horizontal' : 'vertical'] === 'fixed';
    this.gesture = {
      hit,
      session,
      inverse,
      start: mapAffinePoint(inverse, point),
      modifiers: { altKey: event.altKey, shiftKey: event.shiftKey },
      lastPoint: point,
      screenStart: { x: event.clientX, y: event.clientY },
      moved: false,
      horizontal,
      deltaSign: reversePadding ? -1 : 1,
    };
    this.unsubscribeKeyDown = this.context.keyboard.onKeydown(
      this.onModifierChange,
    );
    this.unsubscribeKeyUp = this.context.keyboard.onKeyup(
      this.onModifierChange,
    );
    this.unsubscribe = this.context.state.subscribe(() => {
      const current = this.gesture;
      if (!current) return;
      const selection = this.context.state.getSelection();
      if (
        selection.targets.size !== 1 ||
        !selection.targets.has(sceneTargetKey(current.hit.target)) ||
        !resolveAutoLayoutCanvasState(this.context, point, false, current.hit)
      )
        this.cancel();
    });
    this.context
      .getPlugin<CursorManager>('cursorManager')
      ?.setTemporary(spacingCursor(state, hit));
    this.cursorSet = true;
    this.context.requestRender();
    return true;
  }

  /**
   * Owns the hover cursor where a press would start this edit. The caller
   * passes the state only when its press arbitration gave the knob the win.
   */
  updateHoverCursor(state: AutoLayoutCanvasState | null): void {
    const cursorManager =
      this.context.getPlugin<CursorManager>('cursorManager');
    if (state?.editHit) {
      cursorManager?.setHoverCursor(spacingCursor(state, state.editHit));
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.setHoverCursor(null);
      this.cursorSet = false;
    }
  }

  onPointerMove(event: PointerEvent, point: Point): void {
    const gesture = this.gesture;
    if (!gesture || this.input) return;
    if (
      !gesture.moved &&
      Math.hypot(
        event.clientX - gesture.screenStart.x,
        event.clientY - gesture.screenStart.y,
      ) < 3
    )
      return;
    gesture.moved = true;
    gesture.lastPoint = point;
    this.previewDrag(point, event);
  }

  private previewDrag(
    point: Point,
    event: Pick<KeyboardEvent, 'altKey' | 'shiftKey'>,
  ): void {
    const gesture = this.gesture;
    if (!gesture) return;
    const local = mapAffinePoint(gesture.inverse, point);
    const handle = gesture.hit.handle;
    const delta = gesture.horizontal
      ? local.x - gesture.start.x
      : local.y - gesture.start.y;
    // Shift alone lands on multiples of 10 (13 → 20 → 30); Alt+Shift picks
    // the sides and keeps 1px steps.
    const step = event.shiftKey && !event.altKey ? 10 : 1;
    const raw = Number(handle.value) + delta * gesture.deltaSign;
    this.preview(Math.round(raw / step) * step, event);
  }

  private preview(
    value: number,
    modifiers: SpacingModifiers = { altKey: false, shiftKey: false },
  ): void {
    if (!this.gesture) return;
    this.gesture.session.preview(
      spacingIntents(this.gesture.hit, value, modifiers),
    );
    this.context.requestRender();
  }

  async onPointerUp(event: PointerEvent): Promise<void> {
    const gesture = this.gesture;
    if (!gesture) return;
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      this.cancel();
      return;
    }
    if (gesture.moved) {
      this.previewDrag(gesture.lastPoint, event);
      await this.commit();
      return;
    }
    // A click without a drag types the value, for a gap knob as for padding.
    // An Auto gap has no number to type (and never starts a gesture).
    const value = gesture.hit.handle.value;
    const surface = this.context.interactionSurface;
    if (!surface || value === 'Auto') {
      this.cancel();
      return;
    }
    const viewport = this.context.state.getViewport();
    const canvasRect = this.context.canvas.getBoundingClientRect();
    const surfaceRect = surface.getBoundingClientRect();
    const position = gesture.hit.handle.position;
    this.input = new AutoLayoutValueInput({
      surface,
      position: {
        x:
          position.x * viewport.scale +
          viewport.x +
          canvasRect.left -
          surfaceRect.left,
        y:
          position.y * viewport.scale +
          viewport.y +
          canvasRect.top -
          surfaceRect.top,
      },
      value,
      ariaLabel:
        'side' in gesture.hit.handle
          ? 'Auto layout padding'
          : gesture.hit.handle.axis === 'main'
            ? 'Auto layout gap'
            : 'Auto layout row gap',
      preview: (value) => this.preview(value, gesture.modifiers),
      commit: (value) => this.commitInput(value),
      cancel: () => this.cancel(),
    });
  }

  /** Commits a typed inline value (else cancels); true when one was open. */
  settleInput(): boolean {
    const input = this.input;
    if (!input) return false;
    const value = input.pendingValue();
    if (value === null) this.cancel();
    else this.commitInput(value);
    return true;
  }

  private commitInput(value: number): void {
    const gesture = this.gesture;
    if (!gesture || !this.input) return;
    this.preview(value, gesture.modifiers);
    this.trackInputCommit(this.commit());
  }

  private async commit(): Promise<void> {
    const gesture = this.gesture;
    if (!gesture) return;
    this.detach();
    try {
      await gesture.session.commit('Auto layout spacing');
    } finally {
      gesture.session.cancel();
      this.context.requestRender();
    }
  }
  private detach(): void {
    this.gesture = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unsubscribeKeyDown?.();
    this.unsubscribeKeyUp?.();
    this.unsubscribeKeyDown = null;
    this.unsubscribeKeyUp = null;
    const input = this.input;
    this.input = null;
    input?.destroy();
  }
  cancel(): void {
    const gesture = this.gesture;
    this.detach();
    gesture?.session.cancel();
    if (gesture) this.context.requestRender();
  }
  destroy(): void {
    this.cancel();
  }
}
