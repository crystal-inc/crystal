import {
  decodeTraceMetricId,
  decodeTraceScopeId,
  decodeTraceSiteId,
  makeTraceRef,
  type CanvasTraceRecorder,
} from '@repo/renderer/render-core/trace';
import type { NativeInvokeDiagnostics } from './NativeInvokeQueue';

/** Site 18's bounded numeric facts are documented in the shared site catalog. */
export function nativeInvokeDiagnostics(
  recorder: CanvasTraceRecorder,
): NativeInvokeDiagnostics {
  return {
    recordingToken: () => recorder.recordingToken(),
    now: () => performance.now(),
    onTiming: (event) => {
      const phase = { dispatch: 1, fulfilled: 2, rejected: 3, closed: 4 }[
        event.phase
      ];
      const command =
        event.command === 'frame_commit'
          ? 1
          : event.command === 'resize_surface'
            ? 2
            : event.command.startsWith('read_')
              ? 3
              : 0;
      const metrics: readonly (readonly [number, number | undefined])[] = [
        [1, phase],
        [2, event.queueWaitMs],
        [3, event.survivorWaitMs],
        [4, event.serviceMs],
        [5, event.totalMs],
        [6, event.backlogAtEnqueue],
        [7, event.pendingAtDispatch],
        [8, event.coalescedTotal],
        [9, command],
        [10, event.invocationSeq],
      ];
      recorder.record({
        kind: 'canvas-event',
        priority: 'performance',
        scopeId: decodeTraceScopeId(2),
        siteId: decodeTraceSiteId(18),
        action: 'process',
        subject: 'queue',
        reason: 'manual',
        ...(event.cause === undefined
          ? {}
          : {
              causeRef: makeTraceRef(
                event.cause.producerId,
                event.cause.producerSeq,
              ),
            }),
        facts: metrics.flatMap(([id, value]) =>
          value === undefined
            ? []
            : [
                {
                  kind: 'number' as const,
                  metricId: decodeTraceMetricId(id),
                  value,
                },
              ],
        ),
      });
    },
  };
}
