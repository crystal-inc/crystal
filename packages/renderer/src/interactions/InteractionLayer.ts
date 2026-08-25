import type { EnginePlugin, SharedEngineContext } from '../core/EnginePlugin';
import { EngineLayer } from '../core/EngineLayer';
import type { InteractionMode } from '../types';
import { devTrace, devTraceObjectId } from '@repo/shared';
import { markInputLatency } from '../render-core/latency/activeInputLatencyProbe';
import {
  drainInteractionOps,
  isInteractionCostRecording,
  recordInteractionEventCost,
} from './interactionCost';
import type { InputGesture } from '../render-core/latency/inputLatency';

export interface EscapeContext {
  pointerEvent: PointerEvent;
  canvas: HTMLCanvasElement;
}

export type EscapeResolution =
  | {
      handled: false;
      releasePointer: false;
      task?: undefined;
    }
  | {
      handled: true;
      releasePointer: boolean;
      task?: Promise<void>;
    };

export interface InputHandler extends EnginePlugin {
  readonly priority: number;
  isActiveInMode(mode: InteractionMode): boolean;
  canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean;
  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void | Promise<void>;
  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void | Promise<void>;
  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void | Promise<void>;
  onEscape(context: EscapeContext): EscapeResolution;
  onCancel(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas?: HTMLCanvasElement,
  ): void | Promise<void>;
  isInteractionActive(): boolean;
  isEscapeActive(): boolean;
  /**
   * Which of the measured gestures this handler is performing RIGHT NOW, for
   * input→paint latency. `null` (or absent) means this handler's input is not
   * measured — an unclassified sample would land in whichever bucket happened
   * to be nearest, which is worse than a gap.
   *
   * Asked per event, because one handler performs more than one: a click on a
   * node is `selection` and the drag that follows it is `drag`, from the same
   * object. Adding a gesture to a handler is this one method.
   */
  latencyGesture?(event: PointerEvent): InputGesture | null;
}

export type InteractionCancelReason =
  | 'pointer-cancel'
  | 'lost-capture'
  | 'window-blur'
  | 'page-hidden'
  | 'context-changed'
  | 'reset'
  | 'destroy';

export abstract class BaseInputHandler implements InputHandler {
  abstract readonly name: string;
  abstract readonly priority: number;
  protected context!: SharedEngineContext;

  init(context: SharedEngineContext): void {
    this.context = context;
  }
  isActiveInMode(_mode: InteractionMode): boolean {
    return true;
  }
  abstract canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean;
  abstract onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void;
  abstract onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void;
  abstract onPointerUp(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void>;
  onEscape(_context: EscapeContext): EscapeResolution {
    return { handled: false, releasePointer: false };
  }
  onCancel(
    _reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas?: HTMLCanvasElement,
  ): void | Promise<void> {
    if (!event || !canvas) return;
    const normalized =
      event.type === 'pointercancel'
        ? event
        : new PointerEvent('pointercancel', {
            pointerId: event.pointerId,
            pointerType: event.pointerType,
            clientX: event.clientX,
            clientY: event.clientY,
            button: event.button,
            buttons: event.buttons,
          });
    return this.onPointerUp(normalized, canvas);
  }
  isInteractionActive(): boolean {
    return false;
  }
  isEscapeActive(): boolean {
    return false;
  }
  destroy(): void {}
}

// TODO: Add prototyping after the interaction and presentation runtime model are approved.
export class InteractionLayer extends EngineLayer {
  private mode: InteractionMode = 'select';
  private activeHandler: InputHandler | null = null;
  private activePointerId: number | null = null;
  private activeEvent: PointerEvent | null = null;
  private activeCanvas: HTMLCanvasElement | null = null;
  private activePageId: string | null = null;
  private activeGraph: unknown = null;
  private context: SharedEngineContext | null = null;
  private unsubscribeState: (() => void) | null = null;
  private unsubscribeKeyboard: (() => void) | null = null;
  private escapeTaskPending = false;
  private readonly handleWindowBlur = (): void => {
    this.cancelActive('window-blur');
  };
  private readonly handlePageHide = (): void => {
    this.cancelActive('page-hidden');
  };
  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.cancelActive('page-hidden');
    }
  };
  private readonly handleKeydown = (event: KeyboardEvent): void => {
    const context = this.context;
    if (
      !context ||
      event.defaultPrevented ||
      event.repeat ||
      !isEscapeKey(event) ||
      isEditableTarget(event.target)
    ) {
      return;
    }
    event.preventDefault();

    if (this.escapeTaskPending) return;
    const handler = this.escapeHandler();
    if (handler) {
      const resolution = handler.onEscape(this.escapeContext());
      if (resolution.handled) {
        if (resolution.releasePointer) this.clearActive();
        this.trackEscapeTask(resolution.task);
        return;
      }
      if (handler === this.activeHandler && !handler.isInteractionActive()) {
        this.clearActive();
      }
    }

    const state = context.state;
    if (state.getEditingState().nodeId !== null) {
      context.textEditing?.exitEditing();
      return;
    }
    if (state.getEditingPathId() !== null) {
      state.setEditingPathId(null);
      return;
    }
    const tool = state.getActiveTool();
    if (tool.activeTool !== 'move' || tool.activeSubTool !== 'move') {
      state.setActiveSubTool('move', 'move');
      return;
    }
    if (state.getSelection().targets.size > 0) state.clearSelection();
  };

  initAll(context: SharedEngineContext): void {
    this.context = context;
    this.unsubscribeKeyboard = context.keyboard.onKeydown(this.handleKeydown);
    context.canvas.style.touchAction = 'none';
    this.plugins.sort(
      (a, b) => (b as InputHandler).priority - (a as InputHandler).priority,
    );
    super.initAll(context);
    this.unsubscribeState = context.state.subscribe(() =>
      this.reconcileContext(),
    );
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('pagehide', this.handlePageHide);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  route(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.context?.interactionTasks.canStart()) return;
    this.reconcileContext();
    // Classify BEFORE dispatching. A pointer-up ENDS its gesture, so asking the
    // handler afterwards asks about a gesture that no longer exists — the
    // release of a drag would report itself as a selection.
    const activeBefore = this.activeHandler;
    const gestureBefore = activeBefore?.latencyGesture?.(event) ?? null;
    // One clock read per event, and only while a profiler asked for it. The
    // counters inside the dispatched work are what answer "why", so this
    // bracket is the cheap half of the measurement.
    const measuring = isInteractionCostRecording();
    const started = measuring ? performance.now() : 0;
    this.dispatch(event, canvas);
    if (measuring) {
      recordInteractionEventCost({
        type: event.type,
        handler: (this.activeHandler ?? activeBefore)?.name ?? null,
        routeMs: performance.now() - started,
        ops: drainInteractionOps(),
      });
    }
    // A pointer-DOWN has no active handler until dispatch chooses one, so that
    // one case is classified after. The mark carries the event's own timestamp
    // either way, so nothing about the measurement moved.
    markInputLatency(
      gestureBefore ?? this.activeHandler?.latencyGesture?.(event) ?? null,
      event,
      canvas,
      {
        sceneRevision: this.context.state.getGraph().getVersion(),
        viewport: this.context.state.getViewport(),
      },
    );
  }

  private dispatch(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (event.type === 'pointerdown') {
      devTrace('interaction.pointer-down', () => ({
        pointerId: event.pointerId,
        mode: this.mode,
        activeHandler: this.activeHandler?.name ?? null,
        activePointerId: this.activePointerId,
      }));
      if (
        this.activePointerId !== null &&
        event.pointerId !== this.activePointerId
      ) {
        devTrace('interaction.pointer-down-ignored-secondary', () => ({
          pointerId: event.pointerId,
          activePointerId: this.activePointerId,
        }));
        return;
      }
      const activeHandler = this.activeHandler;
      if (activeHandler?.isInteractionActive()) {
        this.activePointerId = event.pointerId;
        this.activeEvent = event;
        this.activeCanvas = canvas;
        devTrace('interaction.pointer-down-reused-handler', () => ({
          pointerId: event.pointerId,
          handler: activeHandler.name,
        }));
        this.track(activeHandler.onPointerDown(event, canvas));
        return;
      }
      for (const plugin of this.plugins) {
        const handler = plugin as InputHandler;
        if (
          handler.isActiveInMode(this.mode) &&
          handler.canHandle(event, canvas)
        ) {
          this.activeHandler = handler;
          this.activePointerId = event.pointerId;
          this.activeEvent = event;
          this.activeCanvas = canvas;
          this.captureContext();
          devTrace('interaction.handler-selected', () => ({
            pointerId: event.pointerId,
            handler: handler.name,
            priority: handler.priority,
            mode: this.mode,
            pageId: this.activePageId,
            graph: devTraceObjectId(this.activeGraph as object | null, 'graph'),
          }));
          this.track(handler.onPointerDown(event, canvas));
          return;
        }
      }
      devTrace('interaction.no-handler', () => ({
        pointerId: event.pointerId,
        mode: this.mode,
      }));
    } else if (event.type === 'pointermove') {
      if (
        this.activePointerId !== null &&
        event.pointerId !== this.activePointerId
      )
        return;
      if (this.activeHandler) {
        this.activeEvent = event;
        this.track(this.activeHandler.onPointerMove(event, canvas));
      } else {
        for (const plugin of this.plugins) {
          const handler = plugin as InputHandler;
          if (handler.isActiveInMode(this.mode)) {
            this.track(handler.onPointerMove(event, canvas));
          }
        }
      }
    } else if (
      event.type === 'pointerup' ||
      (event.type === 'lostpointercapture' && event.buttons === 0)
    ) {
      if (!this.activeHandler || event.pointerId !== this.activePointerId) {
        devTrace('interaction.pointer-up-ignored', () => ({
          eventType: event.type,
          pointerId: event.pointerId,
          activePointerId: this.activePointerId,
          activeHandler: this.activeHandler?.name ?? null,
        }));
        return;
      }
      const handler = this.activeHandler;
      devTrace('interaction.pointer-up-routed', () => ({
        eventType: event.type,
        pointerId: event.pointerId,
        handler: handler.name,
        pageId: this.activePageId,
        graph: devTraceObjectId(this.activeGraph as object | null, 'graph'),
      }));
      this.activeEvent = event;
      this.track(handler.onPointerUp(event, canvas));
      this.activePointerId = null;
      const remainsActive = handler.isInteractionActive();
      devTrace('interaction.pointer-up-returned', () => ({
        eventType: event.type,
        pointerId: event.pointerId,
        handler: handler.name,
        remainsActive,
      }));
      if (!remainsActive) this.clearActive();
    } else if (
      event.type === 'pointercancel' ||
      event.type === 'lostpointercapture'
    ) {
      if (!this.activeHandler || event.pointerId !== this.activePointerId)
        return;
      this.cancelActive(
        event.type === 'pointercancel' ? 'pointer-cancel' : 'lost-capture',
        event,
        canvas,
      );
    }
  }

  cancelActive(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas: HTMLCanvasElement | null = this.activeCanvas,
  ): void {
    const handler = this.activeHandler;
    const cancellationEvent = event ?? this.activeEvent ?? undefined;
    devTrace('interaction.cancel-active', () => ({
      reason,
      handler: handler?.name ?? null,
      pointerId: cancellationEvent?.pointerId ?? null,
      pageId: this.activePageId,
      graph: devTraceObjectId(this.activeGraph as object | null, 'graph'),
    }));
    this.clearActive();
    if (handler) {
      this.track(
        handler.onCancel(reason, cancellationEvent, canvas ?? undefined),
      );
    }
  }

  async beginReset(): Promise<void> {
    const tasks = this.context?.interactionTasks;
    tasks?.freeze();
    this.cancelActive('reset');
    await tasks?.beginReset();
  }

  endReset(): void {
    this.context?.interactionTasks.endReset();
  }

  private track(result: void | Promise<void>): void {
    if (!result) return;
    void this.context?.interactionTasks.track(result).catch((error: unknown) => {
      console.error('[InteractionLayer] async handler failed', error);
    });
  }

  private trackEscapeTask(task: Promise<void> | undefined): void {
    if (!task) return;
    this.escapeTaskPending = true;
    const tracked = this.context?.interactionTasks.track(task);
    void tracked?.catch(() => {});
    void task
      .finally(() => {
        this.escapeTaskPending = false;
      })
      .catch((error: unknown) => {
        console.error('[InteractionLayer] Escape finalization failed', error);
      })
  }

  private escapeContext(): EscapeContext {
    const event = this.activeEvent;
    return {
      pointerEvent: new PointerEvent('pointerup', {
        pointerId: event?.pointerId ?? 0,
        pointerType: event?.pointerType ?? '',
        isPrimary: event?.isPrimary ?? false,
        clientX: event?.clientX ?? 0,
        clientY: event?.clientY ?? 0,
        screenX: event?.screenX ?? 0,
        screenY: event?.screenY ?? 0,
        ctrlKey: event?.ctrlKey ?? false,
        altKey: event?.altKey ?? false,
        shiftKey: event?.shiftKey ?? false,
        metaKey: event?.metaKey ?? false,
        button: 0,
        buttons: 0,
      }),
      canvas: this.activeCanvas ?? this.context!.canvas,
    };
  }

  private escapeHandler(): InputHandler | null {
    if (this.activeHandler) return this.activeHandler;
    return (
      this.plugins.find((plugin) => {
        const handler = plugin as InputHandler;
        return handler.isActiveInMode(this.mode) && handler.isEscapeActive();
      }) as InputHandler | undefined
    ) ?? null;
  }

  private captureContext(): void {
    const state = this.context?.state;
    this.activePageId = state?.getActivePageId() ?? null;
    this.activeGraph = state?.getGraph() ?? null;
  }

  private reconcileContext(): void {
    const handler = this.activeHandler;
    const context = this.context;
    if (!handler || !context) return;
    const state = context.state;
    if (
      state.getActivePageId() !== this.activePageId ||
      state.getGraph() !== this.activeGraph
    ) {
      devTrace('interaction.context-changed', () => ({
        handler: handler.name,
        capturedPageId: this.activePageId,
        currentPageId: state.getActivePageId(),
        capturedGraph: devTraceObjectId(
          this.activeGraph as object | null,
          'graph',
        ),
        currentGraph: devTraceObjectId(state.getGraph() as object, 'graph'),
      }));
      this.cancelActive('context-changed');
    }
  }

  private clearActive(): void {
    this.activeHandler = null;
    this.activePointerId = null;
    this.activeEvent = null;
    this.activeCanvas = null;
    this.activePageId = null;
    this.activeGraph = null;
  }

  setMode(mode: InteractionMode): void {
    this.mode = mode;
  }
  getMode(): InteractionMode {
    return this.mode;
  }

  destroy(): void {
    this.cancelActive('destroy');
    this.unsubscribeKeyboard?.();
    this.unsubscribeKeyboard = null;
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('pagehide', this.handlePageHide);
    document.removeEventListener(
      'visibilitychange',
      this.handleVisibilityChange,
    );
    this.unsubscribeState?.();
    this.unsubscribeState = null;
    this.context = null;
    super.destroy();
  }
}

function isEscapeKey(event: KeyboardEvent): boolean {
  return event.key === 'Escape';
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable]') !== null;
}
