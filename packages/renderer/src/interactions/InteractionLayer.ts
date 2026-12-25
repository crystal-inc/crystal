import {
  measureDevWork,
  isInputOwnedEvent,
  wasInputDismissal,
  isInputDismissalClickBlocked,
  type CanvasClickAction,
} from '@repo/shared';
import {
  reserveGestureInput,
  type GestureInputReservation,
} from './helpers/gestureInputLatency';
import { exceedsDragThreshold } from './helpers/DragTracker';
import type { EnginePlugin, SharedEngineContext } from '../core/EnginePlugin';
import { EngineLayer } from '../core/EngineLayer';
import type { InteractionMode } from '../types';
import { devTrace, devTraceObjectId } from '@repo/shared';
import {
  cancelInputLatency,
  observeInputLatencyPointer,
} from '../render-core/latency/activeInputLatencyProbe';
import {
  beginInteractionOps,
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
  /** The click action this press would perform; input-dismissal policy is centralized in @repo/shared. */
  clickAction?(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): CanvasClickAction | null;
  isActiveInMode(mode: InteractionMode): boolean;
  canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean;
  onPointerDown(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void>;
  onPointerMove(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void>;
  onPointerUp(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void>;
  onEscape(context: EscapeContext): EscapeResolution;
  onCancel(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas?: HTMLCanvasElement,
  ): void | Promise<void>;
  isInteractionActive(): boolean;
  isEscapeActive(): boolean;
  /**
   * Whether this handler holds the pointer while no gesture is latched: a
   * hover then reaches it alone, so no other handler outlines or tracks what
   * the pointer passes over. Absent means never.
   */
  holdsPointer?(): boolean;
  /**
   * Which of the measured gestures this handler is performing RIGHT NOW, for
   * input→paint latency. `null` (or absent) means this handler's input is not
   * measured: an unclassified sample would land in whichever bucket happened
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
  | 'taken-over'
  | 'reset'
  | 'destroy';

interface ModeHolder {
  readonly mode: InteractionMode;
  /** Tells the holder to stop, when another takes the canvas over. */
  readonly end?: () => void;
}

interface DeferredInputPress {
  readonly event: PointerEvent;
  readonly tool: ReturnType<SharedEngineContext['state']['getActiveTool']>;
  readonly viewport: ReturnType<SharedEngineContext['state']['getViewport']>;
}

interface InteractionDispatchResult {
  readonly handled: boolean;
  readonly task?: Promise<void>;
}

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
  /** Who holds the canvas in a mode, the latest last; see {@link enterMode}. */
  private readonly modeHolders: ModeHolder[] = [];
  private activeHandler: InputHandler | null = null;
  private deferredInputPress: DeferredInputPress | null = null;
  private activePointerId: number | null = null;
  private activeEvent: PointerEvent | null = null;
  private activeCanvas: HTMLCanvasElement | null = null;
  private activePageId: string | null = null;
  private activeGraph: unknown = null;
  private context: SharedEngineContext | null = null;
  private activeEditable = false;
  private unsubscribeState: (() => void) | null = null;
  private unsubscribeKeyboard: (() => void) | null = null;
  /** Routed pointer streams own their Escape terminal independently. */
  private pointerStream = 0;
  private pendingEscape: {
    readonly stream: number;
    readonly task: Promise<void>;
  } | null = null;
  private readonly pendingLatencyReservations =
    new Set<GestureInputReservation>();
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
      isInputOwnedEvent(event) ||
      event.repeat ||
      !isEscapeKey(event)
    ) {
      return;
    }
    event.preventDefault();

    if (this.pendingEscape?.stream === this.pointerStream) return;
    const handler = this.escapeHandler();
    if (handler) {
      const stream = this.pointerStream;
      const resolution = handler.onEscape(this.escapeContext());
      if (resolution.handled) {
        if (resolution.releasePointer && this.pointerStream === stream)
          this.clearActive();
        this.trackEscapeTask(resolution.task, stream);
        return;
      }
      // A synchronous callback may already have accepted another pointer stream.
      if (this.pointerStream !== stream) return;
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
    // handler afterwards asks about a gesture that no longer exists: the
    // release of a drag would report itself as a selection.
    const activeBefore = this.activeHandler;
    const gestureBefore =
      this.deferredInputPress === null
        ? (activeBefore?.latencyGesture?.(event) ?? null)
        : null;
    let latencyReservation =
      gestureBefore === null
        ? null
        : this.reserveLatency(gestureBefore, event, canvas);
    // One clock read per event, and only while a profiler asked for it. The
    // counters inside the dispatched work are what answer "why", so this
    // bracket is the cheap half of the measurement.
    const measuring = isInteractionCostRecording();
    if (measuring) beginInteractionOps();
    const started = measuring ? performance.now() : 0;
    let dispatched: InteractionDispatchResult;
    try {
      dispatched = measureDevWork(
        'input.dispatch',
        () =>
          this.dispatch(event, canvas, (handler) => {
            if (latencyReservation !== null) return;
            const gesture = handler.latencyGesture?.(event) ?? null;
            if (gesture !== null) {
              latencyReservation = this.reserveLatency(gesture, event, canvas);
            }
          }),
        () => ({
          eventType: event.type,
          eventTimestampMs: event.timeStamp,
          activeHandler: activeBefore?.name ?? null,
        }),
      );
    } catch (error) {
      if (measuring) drainInteractionOps();
      if (latencyReservation !== null) {
        this.cancelLatencyReservation(latencyReservation);
      }
      throw error;
    }
    // A gesture in flight owns chrome that lives NOWHERE ELSE: the marquee
    // band, a creation preview, the guides a snap is drawing. None of it is in
    // the document, so no scene or selection change announces it, and a frame
    // has to be asked for or the gesture is invisible until something else
    // happens to wake the loop. The marquee spent a long time relying on
    // exactly that accident: it wrote the selection every move, which woke the
    // loop even when the selection was unchanged. Over empty canvas there is
    // no such write, and the band simply was not drawn.
    //
    // Asked for HERE, once, rather than in each gesture: this is the only place
    // that knows a gesture is latched, so an interaction cannot be written that
    // forgets to draw itself. `activeBefore` covers the release: `pointerup`
    // clears the handler inside `dispatch`, and the frame that removes the band
    // is the one that matters most. An idle hover latches nothing and so still
    // wakes nothing; render-on-demand is unchanged outside a gesture.
    if (activeBefore !== null || this.activeHandler !== null) {
      this.context?.requestRender();
    }
    if (measuring) {
      recordInteractionEventCost({
        type: event.type,
        handler: (this.activeHandler ?? activeBefore)?.name ?? null,
        routeMs: performance.now() - started,
        ops: drainInteractionOps(),
      });
    }
    if (latencyReservation === null) {
      observeInputLatencyPointer(event, canvas);
      return;
    }
    const reservation = latencyReservation;
    if (!dispatched.handled) {
      this.cancelLatencyReservation(reservation);
      return;
    }
    const task = dispatched.task;
    if (task === undefined) {
      this.bindLatencyReservation(reservation);
      return;
    }
    void task.then(
      () => this.bindLatencyReservation(reservation),
      () => this.cancelLatencyReservation(reservation),
    );
  }

  private dispatch(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
    beforeHandle: (handler: InputHandler) => void,
  ): InteractionDispatchResult {
    if (event.type === 'pointerdown') {
      devTrace('interaction.pointer-down', () => ({
        pointerId: event.pointerId,
        mode: this.getMode(),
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
        return { handled: false };
      }
      const activeHandler = this.activeHandler;
      if (activeHandler?.isInteractionActive()) {
        this.pointerStream += 1;
        this.activePointerId = event.pointerId;
        this.activeEvent = event;
        this.activeCanvas = canvas;
        devTrace('interaction.pointer-down-reused-handler', () => ({
          pointerId: event.pointerId,
          handler: activeHandler.name,
        }));
        return this.beginPointerDown(
          activeHandler,
          event,
          canvas,
          beforeHandle,
        );
      }
      for (const plugin of this.plugins) {
        const handler = plugin as InputHandler;
        if (
          (this.context?.state.isEditable() ||
            handler.name === 'selection' ||
            handler.name === 'navigation' ||
            handler.name === 'program-interaction' ||
            handler.name === 'play-interaction') &&
          handler.isActiveInMode(this.getMode()) &&
          handler.canHandle(event, canvas)
        ) {
          this.pointerStream += 1;
          this.activeHandler = handler;
          this.activePointerId = event.pointerId;
          this.activeEvent = event;
          this.activeCanvas = canvas;
          this.captureContext();
          devTrace('interaction.handler-selected', () => ({
            pointerId: event.pointerId,
            handler: handler.name,
            priority: handler.priority,
            mode: this.getMode(),
            pageId: this.activePageId,
            graph: devTraceObjectId(this.activeGraph as object | null, 'graph'),
          }));
          return this.beginPointerDown(handler, event, canvas, beforeHandle);
        }
      }
      devTrace('interaction.no-handler', () => ({
        pointerId: event.pointerId,
        mode: this.getMode(),
      }));
      return { handled: false };
    } else if (event.type === 'pointermove') {
      if (
        this.activePointerId !== null &&
        event.pointerId !== this.activePointerId
      )
        return { handled: false };
      if (this.activeHandler) {
        const handler = this.activeHandler;
        let downTask: Promise<void> | undefined;
        const pending = this.deferredInputPress;
        if (pending) {
          const down = pending.event;
          const scale = pending.viewport.scale;
          if (
            !exceedsDragThreshold(
              (event.clientX - down.clientX) / scale,
              (event.clientY - down.clientY) / scale,
              scale,
            )
          )
            return { handled: true };
          this.deferredInputPress = null;
          beforeHandle(handler);
          downTask = this.track(handler.onPointerDown(down, canvas));
        }
        this.activeEvent = event;
        beforeHandle(handler);
        const moveTask = this.track(handler.onPointerMove(event, canvas));
        return this.handled(
          downTask && moveTask
            ? Promise.all([downTask, moveTask]).then(() => undefined)
            : (moveTask ?? downTask),
        );
      } else {
        const holder = this.plugins.find((plugin) =>
          (plugin as InputHandler).holdsPointer?.(),
        ) as InputHandler | undefined;
        if (holder) {
          this.track(holder.onPointerMove(event, canvas));
          return { handled: true };
        }
        let handled = false;
        for (const plugin of this.plugins) {
          const handler = plugin as InputHandler;
          if (handler.isActiveInMode(this.getMode())) {
            handled = true;
            this.track(handler.onPointerMove(event, canvas));
          }
        }
        return { handled };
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
        return { handled: false };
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
      if (this.deferredInputPress) {
        this.deferredInputPress = null;
        this.activePointerId = null;
        if (!handler.isInteractionActive()) this.clearActive();
        return { handled: true };
      }
      beforeHandle(handler);
      const task = this.track(handler.onPointerUp(event, canvas));
      this.activePointerId = null;
      const remainsActive = handler.isInteractionActive();
      devTrace('interaction.pointer-up-returned', () => ({
        eventType: event.type,
        pointerId: event.pointerId,
        handler: handler.name,
        remainsActive,
      }));
      if (!remainsActive) this.clearActive();
      return this.handled(task);
    } else if (
      event.type === 'pointercancel' ||
      event.type === 'lostpointercapture'
    ) {
      if (!this.activeHandler || event.pointerId !== this.activePointerId)
        return { handled: false };
      this.cancelActive(
        event.type === 'pointercancel' ? 'pointer-cancel' : 'lost-capture',
        event,
        canvas,
      );
      return { handled: true };
    }
    return { handled: false };
  }

  private beginPointerDown(
    handler: InputHandler,
    event: PointerEvent,
    canvas: HTMLCanvasElement,
    beforeHandle: (handler: InputHandler) => void,
  ): InteractionDispatchResult {
    if (
      wasInputDismissal(event) &&
      isInputDismissalClickBlocked(
        event,
        handler.clickAction?.(event, canvas) ?? null,
      )
    ) {
      const state = this.context!.state;
      this.deferredInputPress = {
        event,
        tool: { ...state.getActiveTool() },
        viewport: { ...state.getViewport() },
      };
      return { handled: true };
    }
    beforeHandle(handler);
    return this.handled(this.track(handler.onPointerDown(event, canvas)));
  }

  cancelActive(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas: HTMLCanvasElement | null = this.activeCanvas,
  ): void {
    this.context?.interactionTasks.cancelPresentation();
    const handler = this.activeHandler;
    const cancellationEvent = event ?? this.activeEvent ?? undefined;
    const latencyCanvas = canvas ?? this.context?.canvas ?? null;
    devTrace('interaction.cancel-active', () => ({
      reason,
      handler: handler?.name ?? null,
      pointerId: cancellationEvent?.pointerId ?? null,
      pageId: this.activePageId,
      graph: devTraceObjectId(this.activeGraph as object | null, 'graph'),
    }));
    this.cancelPendingLatencyReservations(latencyCanvas);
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

  private handled(task: Promise<void> | undefined): InteractionDispatchResult {
    return task === undefined ? { handled: true } : { handled: true, task };
  }

  private reserveLatency(
    gesture: InputGesture,
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): GestureInputReservation | null {
    const reservation = reserveGestureInput(
      this.context!,
      canvas,
      gesture,
      event,
    );
    if (reservation) this.pendingLatencyReservations.add(reservation);
    return reservation;
  }

  private bindLatencyReservation(reservation: GestureInputReservation): void {
    if (!this.pendingLatencyReservations.delete(reservation)) return;
    reservation.bind(this.context);
  }

  private cancelLatencyReservation(
    ownedReservation: GestureInputReservation,
  ): void {
    if (!this.pendingLatencyReservations.delete(ownedReservation)) return;
    ownedReservation.cancel();
  }

  private cancelPendingLatencyReservations(
    canvas: HTMLCanvasElement | null,
  ): void {
    if (canvas !== null) cancelInputLatency(canvas);
    for (const ownedReservation of this.pendingLatencyReservations) {
      ownedReservation.cancel();
    }
    this.pendingLatencyReservations.clear();
  }

  private track(result: void | Promise<void>): Promise<void> | undefined {
    if (!result) return undefined;
    const tracked = this.context?.interactionTasks.track(result) ?? result;
    void tracked.catch((error: unknown) => {
      console.error('[InteractionLayer] async handler failed', error);
    });
    return tracked;
  }

  private trackEscapeTask(
    task: Promise<void> | undefined,
    stream: number,
  ): void {
    if (!task) return;
    const pending = { stream, task };
    if (this.pointerStream === stream) this.pendingEscape = pending;
    const tracked = this.context?.interactionTasks.track(task);
    void tracked?.catch(() => {});
    void task
      .finally(() => {
        if (this.pendingEscape === pending) this.pendingEscape = null;
      })
      .catch((error: unknown) => {
        console.error('[InteractionLayer] Escape finalization failed', error);
      });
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
      (this.plugins.find((plugin) => {
        const handler = plugin as InputHandler;
        return (
          handler.isActiveInMode(this.getMode()) && handler.isEscapeActive()
        );
      }) as InputHandler | undefined) ?? null
    );
  }

  private captureContext(): void {
    const state = this.context?.state;
    this.activePageId = state?.getActivePageId() ?? null;
    this.activeGraph = state?.getGraph() ?? null;
    this.activeEditable = state?.isEditable() ?? false;
  }

  private reconcileContext(): void {
    const handler = this.activeHandler;
    const context = this.context;
    if (!context || (!handler && this.pendingLatencyReservations.size === 0)) {
      return;
    }
    const state = context.state;
    const pageId = state.getActivePageId();
    const graph = state.getGraph();
    let ownedContextChanged = false;
    for (const ownedReservation of this.pendingLatencyReservations) {
      if (
        ownedReservation.pageId !== pageId ||
        ownedReservation.graph !== graph
      ) {
        ownedContextChanged = true;
        break;
      }
    }
    if (ownedContextChanged) {
      this.cancelPendingLatencyReservations(context.canvas);
    }
    if (!handler) return;
    const pending = this.deferredInputPress;
    if (pending) {
      const tool = state.getActiveTool();
      const viewport = state.getViewport();
      // A deferred press must never create at a different camera position or
      // through a tool selected after that press. Ordinary live gestures keep
      // their existing behavior.
      if (
        tool.activeTool !== pending.tool.activeTool ||
        tool.activeSubTool !== pending.tool.activeSubTool ||
        viewport.x !== pending.viewport.x ||
        viewport.y !== pending.viewport.y ||
        viewport.scale !== pending.viewport.scale
      ) {
        this.cancelActive('context-changed');
        return;
      }
    }
    if (this.activeEditable && !state.isEditable()) {
      this.cancelActive('context-changed');
      return;
    }
    if (pageId !== this.activePageId || graph !== this.activeGraph) {
      devTrace('interaction.context-changed', () => ({
        handler: handler.name,
        capturedPageId: this.activePageId,
        currentPageId: pageId,
        capturedGraph: devTraceObjectId(
          this.activeGraph as object | null,
          'graph',
        ),
        currentGraph: devTraceObjectId(graph as object, 'graph'),
      }));
      this.cancelActive('context-changed');
    }
  }

  private clearActive(): void {
    this.deferredInputPress = null;
    this.activeHandler = null;
    this.activePointerId = null;
    this.activeEvent = null;
    this.activeCanvas = null;
    this.activePageId = null;
    this.activeGraph = null;
  }

  /**
   * Hold the canvas in `mode` until the returned function is called. The latest
   * holder decides the mode, and one that lets go gives up only its own place:
   * ending late never takes the canvas from whoever came after it.
   */
  enterMode(mode: InteractionMode, end?: () => void): () => void {
    const holder: ModeHolder = { mode, end };
    this.modeHolders.push(holder);
    return () => {
      const index = this.modeHolders.indexOf(holder);
      if (index >= 0) this.modeHolders.splice(index, 1);
    };
  }

  /**
   * {@link enterMode} for a mode under which nothing else may go on: the gesture
   * in flight is cancelled and every other holder is told to end first.
   */
  takeOver(mode: InteractionMode): () => void {
    this.cancelActive('taken-over');
    for (const holder of [...this.modeHolders].reverse()) holder.end?.();
    return this.enterMode(mode);
  }

  getMode(): InteractionMode {
    return this.modeHolders.at(-1)?.mode ?? 'select';
  }

  destroy(): void {
    this.cancelActive('destroy');
    this.pendingEscape = null;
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
