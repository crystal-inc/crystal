import {
  ProfileRecordingTerminalError,
  type ProfileRecordingTerminalErrorCode,
  type ProfileRecordingHost,
  type ProfileRecordingSession,
} from '@repo/product/platform';
import {
  decodeTraceMetricId,
  decodeTraceScopeId,
  decodeTraceSiteId,
  type CanvasTraceRecorder,
  type CausalContextStore,
  type TraceRecordInput,
} from '@repo/renderer/render-core/trace';

interface NativeProfileRecordingError {
  code?: unknown;
  message?: unknown;
}

function isTerminalErrorCode(
  code: unknown,
): code is ProfileRecordingTerminalErrorCode {
  return code === 'stale-session' || code === 'no-active-session';
}

function errorPayload(error: unknown): NativeProfileRecordingError | null {
  if (typeof error === 'object' && error !== null) {
    return error as NativeProfileRecordingError;
  }
  if (typeof error !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(error);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as NativeProfileRecordingError)
      : null;
  } catch {
    return null;
  }
}

function mappedInvokeError(error: unknown): unknown {
  const payload = errorPayload(error);
  if (isTerminalErrorCode(payload?.code)) {
    return new ProfileRecordingTerminalError(
      payload.code,
      typeof payload.message === 'string' ? payload.message : payload.code,
    );
  }
  if (typeof payload?.message === 'string') {
    return new Error(payload.message);
  }
  return error;
}

/*
 * Keep this adapter as the only place that knows how Tauri serializes command
 * failures. Product code sees a typed terminal ownership error or the original
 * transient rejection.
 */
async function invokeProfileCommand<T>(
  invokeFn: NativeProfileRecordingInvoke,
  command: string,
  args: unknown,
): Promise<T> {
  try {
    return (await invokeFn(command, args)) as T;
  } catch (error) {
    throw mappedInvokeError(error);
  }
}

export type NativeProfileRecordingInvoke = (
  command: string,
  args?: unknown,
) => Promise<unknown>;

export interface NativeProfileTraceBridgeOptions {
  readonly recorder: CanvasTraceRecorder;
  readonly causalContexts: CausalContextStore;
}

interface TraceRetryChunk {
  readonly ndjson: string;
  readonly cursor: number;
}

const TRACE_SESSION_SCOPE = decodeTraceScopeId(1);
const TRACE_HEALTH_SCOPE = decodeTraceScopeId(2);
const TRACE_SESSION_SITE = decodeTraceSiteId(1);
const TRACE_HEARTBEAT_SITE = decodeTraceSiteId(2);

function serializeTraceRecords(
  records: ReturnType<CanvasTraceRecorder['snapshotSince']>['records'],
): string {
  return records.length === 0
    ? ''
    : `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
}

function healthInput(
  recorder: CanvasTraceRecorder,
  causalContexts: CausalContextStore,
): TraceRecordInput {
  const health = recorder.snapshotHealth();
  const context = causalContexts.current();
  return {
    kind: 'profiler-health',
    priority: 'health',
    scopeId: TRACE_HEALTH_SCOPE,
    siteId: TRACE_HEARTBEAT_SITE,
    action: 'verify',
    subject: 'profiler',
    reason: 'manual',
    ...context,
    facts: [
      {
        kind: 'number',
        metricId: decodeTraceMetricId(1),
        value: health.lightRetainedRecords,
      },
      {
        kind: 'number',
        metricId: decodeTraceMetricId(2),
        value: health.lightRetainedBytes,
      },
      {
        kind: 'number',
        metricId: decodeTraceMetricId(3),
        value: health.incidentBytes,
      },
      {
        kind: 'number',
        metricId: decodeTraceMetricId(4),
        value: Object.values(health.dropped).reduce(
          (total, count) => total + (count ?? 0),
          0,
        ),
      },
    ],
  };
}

export function createNativeProfileRecordingHost(
  invokeFn: NativeProfileRecordingInvoke,
  trace?: NativeProfileTraceBridgeOptions,
): ProfileRecordingHost {
  let appendTail: Promise<void> = Promise.resolve();
  let traceSessionId: string | null = null;
  let traceCursor = 0;
  let traceRetry: TraceRetryChunk | null = null;
  let finalHealthPrepared = false;

  const serializedAppend = (
    sessionId: string,
    ndjson: string,
  ): Promise<void> => {
    const append = appendTail
      .catch(() => undefined)
      .then(() =>
        invokeProfileCommand<void>(
          invokeFn,
          'plugin:crystal-dev-profile|append',
          { sessionId, ndjson },
        ),
      );
    appendTail = append;
    return append;
  };

  const flushTrace = async (sessionId: string): Promise<void> => {
    if (!trace) return;
    const batch =
      traceRetry ??
      (() => {
        const snapshot = trace.recorder.snapshotSince(traceCursor);
        const ndjson = serializeTraceRecords(snapshot.records);
        return ndjson.length === 0 ? null : { ndjson, cursor: snapshot.cursor };
      })();
    if (!batch) return;
    traceRetry = batch;
    await serializedAppend(sessionId, batch.ndjson);
    if (traceRetry === batch) traceRetry = null;
    traceCursor = batch.cursor;
  };

  return {
    begin(start) {
      return invokeProfileCommand<ProfileRecordingSession>(
        invokeFn,
        'plugin:crystal-dev-profile|begin',
        { start },
      );
    },
    async append(sessionId, ndjson) {
      await serializedAppend(sessionId, ndjson);
    },
    finish(sessionId, stop) {
      return invokeProfileCommand<string>(
        invokeFn,
        'plugin:crystal-dev-profile|finish',
        { sessionId, stop },
      );
    },
    async startTrace(sessionId, context) {
      try {
        if (trace) {
          trace.recorder.startLight({ sessionId });
          trace.recorder.record({
            kind: 'trace-capabilities',
            priority: 'health',
            scopeId: TRACE_SESSION_SCOPE,
            siteId: TRACE_SESSION_SITE,
            action: 'signal',
            subject: 'session',
            reason: 'manual',
          });
          trace.recorder.record({
            kind: 'trace-context',
            priority: 'health',
            scopeId: TRACE_SESSION_SCOPE,
            siteId: TRACE_SESSION_SITE,
            action: 'signal',
            subject: 'session',
            reason: 'manual',
            facts: [
              {
                kind: 'number',
                metricId: decodeTraceMetricId(5),
                value: context.advertisedHeartbeatIntervalMs,
              },
            ],
          });
          traceSessionId = sessionId;
          traceCursor = 0;
          traceRetry = null;
          finalHealthPrepared = false;
          await flushTrace(sessionId);
        }
        await invokeProfileCommand<void>(invokeFn, 'profile_trace_start', {
          sessionId,
          context,
        });
      } catch (error) {
        if (trace && traceSessionId === sessionId) trace.recorder.stop();
        traceSessionId = null;
        traceCursor = 0;
        traceRetry = null;
        finalHealthPrepared = false;
        throw error;
      }
    },
    async heartbeat(sessionId, heartbeat) {
      let nativeHeartbeat = heartbeat;
      if (trace && traceSessionId === sessionId) {
        trace.recorder.record(
          healthInput(trace.recorder, trace.causalContexts),
        );
        const latest = trace.recorder.snapshotSince(traceCursor).latest;
        nativeHeartbeat = {
          ...heartbeat,
          ...(latest === null ? {} : { lastTsRef: latest.ref }),
          ...(latest?.context ?? {}),
        };
      }
      const traceAppend = flushTrace(sessionId);
      const nativeInvoke = invokeProfileCommand<void>(
        invokeFn,
        'profile_trace_heartbeat',
        {
          sessionId,
          heartbeat: nativeHeartbeat,
        },
      );
      await Promise.all([traceAppend, nativeInvoke]);
    },
    async stopTrace(sessionId) {
      if (trace && traceSessionId === sessionId) {
        if (!finalHealthPrepared) {
          trace.recorder.record(
            healthInput(trace.recorder, trace.causalContexts),
          );
          finalHealthPrepared = true;
        }
        await flushTrace(sessionId);
      }
      await invokeProfileCommand<void>(invokeFn, 'profile_trace_stop', {
        sessionId,
      });
      if (trace && traceSessionId === sessionId) {
        trace.recorder.stop();
        traceSessionId = null;
        traceCursor = 0;
        traceRetry = null;
        finalHealthPrepared = false;
      }
    },
  };
}
