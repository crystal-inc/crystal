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
  type TraceLossSummaryV2,
  type TraceRecordInput,
} from '@repo/renderer/render-core/trace';

interface NativeProfileRecordingErrorPayload {
  code?: unknown;
  message?: unknown;
  persistenceHealth?: unknown;
}

class NativeProfileRecordingError extends Error {
  override readonly name = 'NativeProfileRecordingError';
  readonly code: unknown;
  readonly persistenceHealth: unknown;

  constructor(code: unknown, message: string, persistenceHealth: unknown) {
    super(message);
    this.code = code;
    this.persistenceHealth = persistenceHealth;
  }
}

function isTerminalErrorCode(
  code: unknown,
): code is ProfileRecordingTerminalErrorCode {
  return code === 'stale-session' || code === 'no-active-session';
}

function errorPayload(
  error: unknown,
): NativeProfileRecordingErrorPayload | null {
  if (typeof error === 'object' && error !== null) {
    return error as NativeProfileRecordingErrorPayload;
  }
  if (typeof error !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(error);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as NativeProfileRecordingErrorPayload)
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
    return new NativeProfileRecordingError(
      payload.code,
      payload.message,
      payload.persistenceHealth,
    );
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

interface AppendHead {
  readonly sessionId: string;
  readonly ndjson: string;
  readonly acknowledge: () => void;
}

interface NativeTraceStopResult {
  readonly losses: readonly TraceLossSummaryV2[];
}

type TraceNumericContext = Readonly<{
  sceneRevision?: number;
  viewportRevision?: number;
  inputSeq?: number;
  gestureSeq?: number;
  scenarioStepSeq?: number;
}>;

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
  context: TraceNumericContext,
): TraceRecordInput {
  const health = recorder.snapshotHealth();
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
  let appendHead: AppendHead | null = null;
  let traceSessionId: string | null = null;
  let traceCursor = 0;
  let traceRetry: TraceRetryChunk | null = null;
  let finalTraceRetry: TraceRetryChunk | null = null;
  let traceFrozen = false;
  let nativeStartAttemptedSessionId: string | null = null;
  let nativeStopLosses: readonly TraceLossSummaryV2[] = [];

  const sameAppend = (left: AppendHead, right: AppendHead): boolean =>
    left.sessionId === right.sessionId && left.ndjson === right.ndjson;

  const invokeAppend = async (head: AppendHead): Promise<void> => {
    await invokeProfileCommand<void>(
      invokeFn,
      'plugin:crystal-dev-profile|append',
      { sessionId: head.sessionId, ndjson: head.ndjson },
    );
  };

  const acknowledgeAppend = (head: AppendHead): void => {
    if (appendHead === head) appendHead = null;
    head.acknowledge();
  };

  const reconcileAppendHead = async (): Promise<AppendHead | null> => {
    const retained = appendHead;
    if (retained === null) return null;
    await invokeAppend(retained);
    acknowledgeAppend(retained);
    return retained;
  };

  const serializedAppend = (
    sessionId: string,
    ndjson: string,
    acknowledge: () => void = () => undefined,
  ): Promise<void> => {
    const requested = Object.freeze({ sessionId, ndjson, acknowledge });
    const append = appendTail
      .catch(() => undefined)
      .then(async () => {
        const reconciled = await reconcileAppendHead();
        if (reconciled !== null && sameAppend(reconciled, requested)) return;
        appendHead = requested;
        await invokeAppend(requested);
        acknowledgeAppend(requested);
      });
    appendTail = append;
    return append;
  };

  const serializedFinish = <T>(
    sessionId: string,
    stop: unknown,
  ): Promise<T> => {
    const finish = appendTail
      .catch(() => undefined)
      .then(async () => {
        await reconcileAppendHead();
        return invokeProfileCommand<T>(
          invokeFn,
          'plugin:crystal-dev-profile|finish',
          { sessionId, stop },
        );
      });
    appendTail = finish.then(
      () => undefined,
      () => undefined,
    );
    return finish;
  };

  const flushChunk = async (
    sessionId: string,
    batch: TraceRetryChunk,
    clear: () => void,
  ): Promise<void> => {
    await serializedAppend(sessionId, batch.ndjson, () => {
      clear();
      traceCursor = batch.cursor;
    });
  };

  const flushTrace = async (sessionId: string): Promise<void> => {
    if (!trace) return;
    if (traceRetry === null && !traceFrozen) {
      const snapshot = trace.recorder.snapshotSince(traceCursor);
      const ndjson = serializeTraceRecords(snapshot.records);
      if (ndjson.length !== 0) {
        traceRetry = Object.freeze({ ndjson, cursor: snapshot.cursor });
      }
    }
    const regular = traceRetry;
    if (regular !== null) {
      await flushChunk(sessionId, regular, () => {
        if (traceRetry === regular) traceRetry = null;
      });
    }
    const final = finalTraceRetry;
    if (final !== null) {
      await flushChunk(sessionId, final, () => {
        if (finalTraceRetry === final) finalTraceRetry = null;
      });
    }
  };

  const healthContext = (): TraceNumericContext => {
    if (!trace) return {};
    const saved =
      trace.recorder.snapshotSince(traceCursor).latest?.context ?? {};
    const active = trace.causalContexts.current();
    return {
      ...saved,
      ...(active.sceneRevision === undefined
        ? {}
        : { sceneRevision: active.sceneRevision }),
      ...(active.viewportRevision === undefined
        ? {}
        : { viewportRevision: active.viewportRevision }),
      ...(active.inputSeq === undefined ? {} : { inputSeq: active.inputSeq }),
      ...(active.gestureSeq === undefined
        ? {}
        : { gestureSeq: active.gestureSeq }),
      ...(active.scenarioStepSeq === undefined
        ? {}
        : { scenarioStepSeq: active.scenarioStepSeq }),
    };
  };

  const freezeTrace = (includeFinalHealth: boolean): void => {
    if (!trace || traceFrozen) return;
    if (includeFinalHealth) {
      trace.recorder.record(healthInput(trace.recorder, healthContext()));
    }
    const drain = trace.recorder.stop();
    const afterCursor = traceRetry?.cursor ?? traceCursor;
    const records = drain.records.filter(
      (record) => record.producerSeq > afterCursor,
    );
    const ndjson = serializeTraceRecords(records);
    if (ndjson.length !== 0) {
      finalTraceRetry = Object.freeze({
        ndjson,
        cursor: records.at(-1)!.producerSeq,
      });
    }
    traceFrozen = true;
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
    async finish(sessionId, stop) {
      const terminalStop =
        nativeStopLosses.length === 0
          ? stop
          : {
              ...stop,
              losses: [
                ...((stop as { losses?: readonly TraceLossSummaryV2[] })
                  .losses ?? []),
                ...nativeStopLosses,
              ],
            };
      const path = await serializedFinish<string>(sessionId, terminalStop);
      nativeStopLosses = [];
      return path;
    },
    async startTrace(sessionId, context) {
      nativeStartAttemptedSessionId = null;
      nativeStopLosses = [];
      try {
        if (trace) {
          trace.recorder.startLight({ sessionId });
          traceSessionId = sessionId;
          traceCursor = 0;
          traceRetry = null;
          finalTraceRetry = null;
          traceFrozen = false;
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
          await flushTrace(sessionId);
        }
        nativeStartAttemptedSessionId = sessionId;
        await invokeProfileCommand<void>(invokeFn, 'profile_trace_start', {
          sessionId,
          context,
        });
      } catch (error) {
        if (trace && traceSessionId === sessionId) freezeTrace(false);
        throw error;
      }
    },
    async heartbeat(sessionId, heartbeat) {
      let nativeHeartbeat = heartbeat;
      if (trace && traceSessionId === sessionId) {
        trace.recorder.record(healthInput(trace.recorder, healthContext()));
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
        freezeTrace(true);
        await flushTrace(sessionId);
      }
      if (nativeStartAttemptedSessionId === sessionId) {
        const stopped =
          await invokeProfileCommand<NativeTraceStopResult | void>(
            invokeFn,
            'profile_trace_stop',
            { sessionId },
          );
        nativeStopLosses = stopped?.losses ?? [];
      }
      if (trace && traceSessionId === sessionId) {
        traceSessionId = null;
        traceCursor = 0;
        traceRetry = null;
        finalTraceRetry = null;
        traceFrozen = false;
      }
      if (nativeStartAttemptedSessionId === sessionId) {
        nativeStartAttemptedSessionId = null;
      }
    },
  };
}
