import type { SharedEngineContext } from '../../core/EnginePlugin';
import { reserveInputLatency } from '../../render-core/latency/activeInputLatencyProbe';
import type { InputGesture } from '../../render-core/latency/inputLatency';

export interface GestureInputReservation {
  readonly pageId: ReturnType<SharedEngineContext['state']['getActivePageId']>;
  readonly graph: ReturnType<SharedEngineContext['state']['getGraph']>;
  bind(context: SharedEngineContext | null): void;
  cancel(): void;
}

/** An input belongs to the page it started on, including across asynchronous handlers. */
export function reserveGestureInput(
  context: SharedEngineContext,
  canvas: HTMLCanvasElement,
  gesture: InputGesture,
  event: MouseEvent,
): GestureInputReservation | null {
  const reservation = reserveInputLatency(gesture, event, canvas);
  if (!reservation) return null;
  try {
    const pageId = context.state.getActivePageId();
    const graph = context.state.getGraph();
    return {
      pageId,
      graph,
      cancel: reservation.cancel,
      bind(current) {
        try {
          if (
            current &&
            current.state.getActivePageId() === pageId &&
            current.state.getGraph() === graph
          ) {
            reservation.bind({
              sceneRevision: graph.getVersion(),
              viewport: current.state.getViewport(),
            });
            return;
          }
        } catch {
          // A disposed page may already reject reads.
        }
        reservation.cancel();
      },
    };
  } catch (error) {
    reservation.cancel();
    throw error;
  }
}
