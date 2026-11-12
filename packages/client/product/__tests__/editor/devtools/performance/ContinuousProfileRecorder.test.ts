import {
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import {
  TRACE_CLOCKS,
  TRACE_PROBES,
  type TraceClockId,
  type TraceProbeId,
} from '@repo/renderer/render-core/trace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileRecordingHost, ProfileRecordingStart } from '@/platform';
import { ContinuousProfileRecorder } from '@/features/editor/devtools/tabs/performance/ContinuousProfileRecorder';
import type { ReactCommitSample } from '@/features/editor/devtools/tabs/performance/profileSessionRecords';
import type { ProfilerFrame } from '@/features/editor/devtools/tabs/performance/profilerReducers';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve'];
  let reject!: Deferred<T>['reject'];
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function snapshot(): FrameMetricsSnapshot {
  return {
    frameType: 0,
    tilesPainted: 0,
    tilesPendingRemaining: 0,
    cacheHits: 0,
    cacheMisses: 0,
    tilesRerastered: 0,
    evictions: 0,
    saveLayers: 0,
    effectRebakes: 0,
    instanceRebakes: 0,
    paintWalkNodes: 0,
    reindexActive: 0,
    imageDecodes: 0,
    deltaApplyUs: 0,
    vramResourceCount: 0,
    vramResourceBytes: 0,
    vramPurgeableBytes: 0,
    vramTileEst: 0,
    vramInstanceEst: 0,
    vramImageEst: 0,
    vramTextAtlasResidual: 0,
    reindexUs: 0,
    decodeUs: 0,
    instanceSnapshotUs: 0,
    textLayoutUs: 0,
    overrideTextUs: 0,
    tilePaintUs: 0,
    blitVisibleUs: 0,
    blitChromeUs: 0,
    flushSubmitUs: 0,
    assetUpgradeUs: 0,
    housekeepingUs: 0,
    evictionUs: 0,
    stalenessUs: 0,
    totalFrameUs: 0,
    unattributedFrameUs: 0,
    programLiveVisible: 0,
    programCompiles: 0,
    programEffectBakes: 0,
    programEffectDensityReductions: 0,
    programPointerLiveVisible: 0,
    imageUploads: 0,
    blankVisibleTiles: 0,
    blitStretchMilli: 0,
    snapshotVariantCount: 0,
    effectNodeCount: 0,
    tilesBlitted: 0,
    staleTilesBlitted: 0,
    ghostsPruned: 0,
    bakeScaleMilli: 0,
    liveScaleMilli: 0,
    staleContentTiles: 0,
    visibleCachedTiles: 0,
    phantomPixels: 0,
    phantomChecked: 0,
    phantomUs: 0,
    paint: { ...PAINT_BREAKDOWN_ZERO },
    textNodesScanned: 0,
    textNodesLaidOut: 0,
    retainedTiles: 0,
  };
}

const START: ProfileRecordingStart = {
  startedAtUnixMs: 1_700_000_000_000,
  platform: 'webcontent',
  build: 'test-build',
  qualification: {
    buildMode: 'development',
    viewport: {
      deviceWidth: 2880,
      deviceHeight: 1800,
      devicePixelRatio: 2,
      observedRefreshIntervalMs: 16.667,
    },
    profilerMode: 'light',
    enabledProbes: [
      TRACE_PROBES['ts-routing'] as TraceProbeId,
      TRACE_PROBES.queue as TraceProbeId,
      TRACE_PROBES['input-to-present'] as TraceProbeId,
    ],
    probes: [
      {
        probeId: TRACE_PROBES['ts-routing'] as TraceProbeId,
        state: 'supported',
        trusted: true,
      },
      {
        probeId: TRACE_PROBES['input-to-present'] as TraceProbeId,
        state: 'supported',
        trusted: true,
      },
    ],
    clocks: [
      {
        clockId: TRACE_CLOCKS['performance-now'] as TraceClockId,
        state: 'supported',
        trusted: true,
        synchronized: false,
      },
    ],
  },
};

function commit(timestampMs: number): ReactCommitSample {
  return {
    kind: 'react-commit',
    timestampMs,
    boundaryId: 'toolbar',
    phase: 'update',
    actualDurationMs: timestampMs,
    baseDurationMs: timestampMs + 1,
    startTimeMs: timestampMs - 1,
    commitTimeMs: timestampMs,
  };
}

function frame(timestampMs: number): ProfilerFrame {
  return { snapshot: snapshot(), timestampMs, deltaMs: 16.7 };
}

function fakeHost(): ProfileRecordingHost {
  return {
    begin: vi.fn(async () => ({
      sessionId: 'session-1',
      path: '/tmp/crystal-profile.ndjson',
    })),
    append: vi.fn(async () => undefined),
    finish: vi.fn(async () => '/tmp/crystal-profile.ndjson'),
  };
}

function recorder(
  host: ProfileRecordingHost | undefined,
  options: { flushIntervalMs?: number; nowMonotonicMs?: () => number } = {},
): ContinuousProfileRecorder {
  return new ContinuousProfileRecorder(host, {
    flushIntervalMs: options.flushIntervalMs ?? 250,
    maxBatchRecords: 3,
    maxQueuedRecords: 5,
    nowUnixMs: () => 1_700_000_000_000,
    nowMonotonicMs: options.nowMonotonicMs ?? (() => performance.now()),
  });
}

function recordsIn(ndjson: string): Array<Record<string, unknown>> {
  return ndjson
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
}

describe('ContinuousProfileRecorder', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts v2 native tracing before recording and heartbeats independently every 250 ms', async () => {
    // This catches arming UI/measurement cadence before the native watchdog and
    // accidentally coupling heartbeat cadence to the configurable flush timer.
    const events: string[] = [];
    const host = fakeHost();
    host.startTrace = vi.fn(async () => {
      events.push('trace-start');
    });
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi.fn(async () => undefined);
    vi.mocked(host.begin).mockImplementationOnce(async (start) => {
      events.push(`begin-v${start.version}`);
      return { sessionId: 'session-1', path: '/tmp/profile.ndjson' };
    });
    const subject = recorder(host, { flushIntervalMs: 1_000 });

    await subject.start(START);
    expect(events).toEqual(['begin-v2', 'trace-start']);
    expect(host.begin).toHaveBeenCalledWith({ ...START, version: 2 });
    expect(subject.getSnapshot().status).toBe('recording');
    await vi.advanceTimersByTimeAsync(249);
    expect(host.heartbeat).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(host.heartbeat).toHaveBeenCalledWith('session-1', {
      heartbeatSeq: 1,
      monotonicMs: 250,
    });
    expect(host.append).not.toHaveBeenCalled();
  });

  it('quantizes fractional and jittering clocks without sending invalid native heartbeat DTOs', async () => {
    const readings = [
      250.375,
      250.625,
      249.875,
      Number.NaN,
      -1,
      Number.MAX_SAFE_INTEGER + 1,
      251.999,
    ];
    const host = fakeHost();
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi.fn(async () => undefined);
    const subject = recorder(host, {
      flushIntervalMs: 1_000,
      nowMonotonicMs: () => readings.shift()!,
    });
    const listener = vi.fn();
    subject.subscribe(listener);
    await subject.start(START);
    listener.mockClear();

    await vi.advanceTimersByTimeAsync(750);
    expect(host.heartbeat).toHaveBeenCalledTimes(3);
    expect(
      vi.mocked(host.heartbeat).mock.calls.map(([, value]) => value),
    ).toEqual([
      { heartbeatSeq: 1, monotonicMs: 250 },
      { heartbeatSeq: 2, monotonicMs: 250 },
      { heartbeatSeq: 3, monotonicMs: 250 },
    ]);
    expect(listener).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_250);
    expect(host.heartbeat).toHaveBeenCalledTimes(4);
    expect(subject.getSnapshot()).toMatchObject({
      persistenceDegraded: true,
      error: 'Heartbeat clock must be a finite non-negative JSON-safe number.',
    });
    expect(host.heartbeat).toHaveBeenLastCalledWith('session-1', {
      heartbeatSeq: 4,
      monotonicMs: 251,
    });
    expect(
      vi
        .mocked(host.heartbeat)
        .mock.calls.every(([, heartbeat]) =>
          Number.isSafeInteger(heartbeat.monotonicMs),
        ),
    ).toBe(true);
  });

  it('finalizes a begun plugin session when native trace start fails without arming timers', async () => {
    // This catches claiming an active watchdog-backed recording after only the
    // plugin writer started.
    const host = fakeHost();
    host.startTrace = vi.fn(async () => {
      throw new Error('native watchdog unavailable');
    });
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi.fn(async () => undefined);
    const subject = recorder(host);

    await subject.start(START);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(host.finish).toHaveBeenCalledWith('session-1', {
      finishedAtUnixMs: 1_700_000_000_000,
      seq: 0,
      reactCommitCount: 0,
      renderFrameCount: 0,
      droppedCount: 0,
      losses: [],
    });
    expect(host.stopTrace).toHaveBeenCalledWith('session-1');
    expect(host.heartbeat).not.toHaveBeenCalled();
    expect(subject.getSnapshot()).toMatchObject({
      status: 'failed',
      path: null,
      error: 'native watchdog unavailable',
    });
  });

  it('retains failed start ownership until native cleanup retries before finish', async () => {
    const events: string[] = [];
    const host = fakeHost();
    host.startTrace = vi.fn(async () => {
      events.push('start');
      throw new Error('native watchdog unavailable');
    });
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi
      .fn()
      .mockImplementationOnce(async () => {
        events.push('stop-failed');
        throw new Error('native cleanup uncertain');
      })
      .mockImplementationOnce(async () => {
        events.push('stop-retried');
      });
    vi.mocked(host.finish).mockImplementation(async () => {
      events.push('finish');
      return '/tmp/crystal-profile.ndjson';
    });
    const subject = recorder(host);

    await subject.start(START);
    expect(subject.getSnapshot()).toMatchObject({
      status: 'failed',
      path: '/tmp/crystal-profile.ndjson',
      persistenceDegraded: true,
      error:
        'native watchdog unavailable; native cleanup pending: native cleanup uncertain',
    });
    expect(host.finish).not.toHaveBeenCalled();

    await subject.stop();
    expect(events).toEqual(['start', 'stop-failed', 'stop-retried', 'finish']);
    expect(subject.getSnapshot().status).toBe('idle');
  });

  it('bounds heartbeat work to one flight and one coalesced latest payload without notifying subscribers', async () => {
    // This catches timer-driven promise fan-out and React work when a delayed
    // native heartbeat settles.
    const host = fakeHost();
    const first = deferred<void>();
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi.fn().mockReturnValueOnce(first.promise);
    host.stopTrace = vi.fn(async () => undefined);
    const subject = recorder(host, { flushIntervalMs: 1_000 });
    const listener = vi.fn();
    subject.subscribe(listener);
    await subject.start(START);
    listener.mockClear();

    await vi.advanceTimersByTimeAsync(750);
    expect(host.heartbeat).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    first.resolve(undefined);
    await vi.waitFor(() => {
      expect(host.heartbeat).toHaveBeenCalledTimes(2);
    });
    expect(host.heartbeat).toHaveBeenLastCalledWith('session-1', {
      heartbeatSeq: 3,
      monotonicMs: 750,
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('coalesces after a delayed heartbeat rejection without notifying subscribers', async () => {
    // This catches rejection handling accidentally publishing React work or
    // abandoning the newest payload retained behind the failed flight.
    const host = fakeHost();
    const first = deferred<void>();
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(undefined);
    host.stopTrace = vi.fn(async () => undefined);
    const subject = recorder(host, { flushIntervalMs: 1_000 });
    const listener = vi.fn();
    subject.subscribe(listener);
    await subject.start(START);
    listener.mockClear();

    await vi.advanceTimersByTimeAsync(500);
    expect(host.heartbeat).toHaveBeenCalledTimes(1);
    first.reject(new Error('native heartbeat failed'));
    await vi.waitFor(() => {
      expect(host.heartbeat).toHaveBeenCalledTimes(2);
    });
    expect(host.heartbeat).toHaveBeenLastCalledWith('session-1', {
      heartbeatSeq: 2,
      monotonicMs: 500,
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it('waits for heartbeat settlement then stops native trace before draining and finishing', async () => {
    // This catches finish closing the shared writer before final TS/native
    // evidence and proves both timers are cleared by stop.
    const events: string[] = [];
    const host = fakeHost();
    const heartbeat = deferred<void>();
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi.fn(() => heartbeat.promise);
    host.stopTrace = vi.fn(async () => {
      events.push('trace-stop');
    });
    vi.mocked(host.append).mockImplementation(async () => {
      events.push('append');
    });
    vi.mocked(host.finish).mockImplementation(async () => {
      events.push('finish');
      return '/tmp/profile.ndjson';
    });
    const subject = recorder(host, { flushIntervalMs: 1_000 });
    await subject.start(START);
    subject.recordReactCommit(commit(1));
    await vi.advanceTimersByTimeAsync(250);

    const stopping = subject.stop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(host.heartbeat).toHaveBeenCalledTimes(1);
    expect(host.stopTrace).not.toHaveBeenCalled();
    heartbeat.resolve(undefined);
    await stopping;

    expect(events).toEqual(['trace-stop', 'append', 'finish']);
  });

  it('retains a trace-enabled session for exact stop retry and never finishes on native stop failure', async () => {
    // This catches losing plugin ownership after a retryable watchdog drain
    // failure.
    const host = fakeHost();
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi
      .fn()
      .mockRejectedValueOnce(new Error('watchdog sink full'))
      .mockResolvedValueOnce(undefined);
    const subject = recorder(host);
    await subject.start(START);

    await subject.stop();
    expect(subject.getSnapshot()).toMatchObject({
      status: 'failed',
      path: '/tmp/crystal-profile.ndjson',
    });
    expect(host.finish).not.toHaveBeenCalled();

    await subject.stop();
    expect(host.stopTrace).toHaveBeenCalledTimes(2);
    expect(host.finish).toHaveBeenCalledTimes(1);
    expect(subject.getSnapshot().status).toBe('idle');
  });

  it('stays starting until begin resolves, then records with the returned path', async () => {
    // This catches arming collection before native persistence has created and
    // flushed the session file.
    const host = fakeHost();
    const beginning = deferred<{ sessionId: string; path: string }>();
    vi.mocked(host.begin).mockReturnValueOnce(beginning.promise);
    const subject = recorder(host);

    const starting = subject.start(START);
    expect(subject.getSnapshot()).toMatchObject({
      available: true,
      status: 'starting',
      path: null,
    });

    beginning.resolve({
      sessionId: 'session-1',
      path: '/tmp/profile-1.ndjson',
    });
    await starting;

    expect(host.begin).toHaveBeenCalledWith(START);
    expect(subject.getSnapshot()).toMatchObject({
      available: true,
      status: 'recording',
      path: '/tmp/profile-1.ndjson',
    });
  });

  it('queues commits and frames without appending until the 250 ms cadence', async () => {
    // This catches native invocation inside measurement callbacks and an
    // off-by-one cadence that flushes before the documented interval.
    const host = fakeHost();
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(10));
    subject.recordRenderFrame(frame(11));
    expect(host.append).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(249);
    expect(host.append).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(host.append).toHaveBeenCalledTimes(1);
    expect(
      recordsIn(vi.mocked(host.append).mock.calls[0]![1]).map(
        (record) => record.kind,
      ),
    ).toEqual(['react-commit', 'render-frame']);
  });

  it('requests an early append after maxBatchRecords without invoking native synchronously', async () => {
    // This catches a threshold that either waits for the timer or performs
    // filesystem work directly inside an enqueue method.
    const host = fakeHost();
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(1));
    subject.recordReactCommit(commit(2));
    subject.recordReactCommit(commit(3));
    expect(host.append).not.toHaveBeenCalled();

    await Promise.resolve();
    expect(host.append).toHaveBeenCalledTimes(1);
  });

  it('allows only one append in flight across later timer ticks', async () => {
    // This catches promise fan-out when the filesystem is slower than the flush
    // cadence.
    const host = fakeHost();
    const firstAppend = deferred<void>();
    vi.mocked(host.append).mockReturnValueOnce(firstAppend.promise);
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(1));
    subject.recordReactCommit(commit(2));
    subject.recordReactCommit(commit(3));
    await Promise.resolve();
    expect(host.append).toHaveBeenCalledTimes(1);

    subject.recordReactCommit(commit(4));
    await vi.advanceTimersByTimeAsync(250);
    expect(host.append).toHaveBeenCalledTimes(1);

    firstAppend.resolve(undefined);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(250);
    expect(host.append).toHaveBeenCalledTimes(2);
  });

  it('waits for an append, drains newer records, then finishes and retains the completed path', async () => {
    // This catches stop closing the native writer before both the active batch
    // and the records queued behind it have persisted.
    const host = fakeHost();
    const firstAppend = deferred<void>();
    vi.mocked(host.append).mockReturnValueOnce(firstAppend.promise);
    vi.mocked(host.finish).mockResolvedValueOnce('/tmp/completed.ndjson');
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(1));
    subject.recordReactCommit(commit(2));
    subject.recordReactCommit(commit(3));
    await Promise.resolve();
    subject.recordRenderFrame(frame(4));

    const stopping = subject.stop();
    expect(subject.getSnapshot().status).toBe('stopping');
    expect(host.finish).not.toHaveBeenCalled();

    firstAppend.resolve(undefined);
    await stopping;

    expect(host.append).toHaveBeenCalledTimes(2);
    expect(host.finish).toHaveBeenCalledWith('session-1', {
      finishedAtUnixMs: 1_700_000_000_000,
      seq: 4,
      reactCommitCount: 3,
      renderFrameCount: 1,
      droppedCount: 0,
    });
    expect(subject.getSnapshot()).toMatchObject({
      status: 'idle',
      path: null,
      lastCompletedPath: '/tmp/completed.ndjson',
    });
  });

  it('retries an in-flight batch that fails while stop is draining', async () => {
    // This catches stop abandoning the retained retry batch merely because the
    // append that was active when stop began reported a failure.
    const host = fakeHost();
    const firstAppend = deferred<void>();
    vi.mocked(host.append)
      .mockReturnValueOnce(firstAppend.promise)
      .mockResolvedValue(undefined);
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(1));
    subject.recordReactCommit(commit(2));
    subject.recordReactCommit(commit(3));
    await Promise.resolve();

    const stopping = subject.stop();
    firstAppend.reject(new Error('transient disk error'));
    await stopping;

    expect(host.append).toHaveBeenCalledTimes(2);
    expect(vi.mocked(host.append).mock.calls[1]![1]).toBe(
      vi.mocked(host.append).mock.calls[0]![1],
    );
    expect(host.finish).toHaveBeenCalledTimes(1);
    expect(subject.getSnapshot().status).toBe('idle');
  });

  it('caps queued evidence at the newest records and reports aggregate overflow once persistence resumes', async () => {
    // This catches unbounded growth, retaining stale evidence instead of the
    // latest symptoms, or failing to account for discarded measurements.
    const host = fakeHost();
    const firstAppend = deferred<void>();
    vi.mocked(host.append).mockReturnValueOnce(firstAppend.promise);
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(100));
    subject.recordReactCommit(commit(101));
    subject.recordReactCommit(commit(102));
    await Promise.resolve();

    for (let timestampMs = 1; timestampMs <= 8; timestampMs += 1) {
      subject.recordReactCommit(commit(timestampMs));
    }
    await vi.advanceTimersByTimeAsync(250);

    expect(subject.getSnapshot()).toMatchObject({
      queuedRecordCount: 5,
      droppedCount: 3,
    });
    expect(host.append).toHaveBeenCalledTimes(1);

    firstAppend.resolve(undefined);
    await Promise.resolve();
    await subject.stop();

    const resumedRecords = vi
      .mocked(host.append)
      .mock.calls.slice(1)
      .flatMap((call) => recordsIn(call[1]));
    expect(
      resumedRecords.filter((record) => record.kind === 'records-dropped'),
    ).toEqual([expect.objectContaining({ source: 'pending-queue', count: 3 })]);
    expect(
      resumedRecords
        .filter((record) => record.kind === 'react-commit')
        .map((record) => record.timestampMs),
    ).toEqual([4, 5, 6, 7, 8]);
  });

  it('retries the identical failed batch before assigning sequences to newer queued data', async () => {
    // This catches sequence gaps or reordering caused by rebuilding a rejected
    // append from the live queue.
    const host = fakeHost();
    vi.mocked(host.append)
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValue(undefined);
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(1));
    subject.recordReactCommit(commit(2));
    subject.recordReactCommit(commit(3));
    await Promise.resolve();
    await Promise.resolve();

    const failedBatch = vi.mocked(host.append).mock.calls[0]![1];
    expect(subject.getSnapshot().persistenceDegraded).toBe(true);
    subject.recordReactCommit(commit(4));

    await vi.advanceTimersByTimeAsync(250);
    expect(vi.mocked(host.append).mock.calls[1]![1]).toBe(failedBatch);

    await vi.advanceTimersByTimeAsync(250);
    const newerBatch = recordsIn(vi.mocked(host.append).mock.calls[2]![1]);
    expect(newerBatch).toEqual([
      expect.objectContaining({ kind: 'react-commit', seq: 4, timestampMs: 4 }),
    ]);
    expect(subject.getSnapshot().persistenceDegraded).toBe(false);
  });

  it('reports retried pending-queue loss once in both v1 count and the v2 terminal ledger', async () => {
    // This catches clearing the loss delta while its batch is rejected, or
    // counting the immutable retry batch again when it later succeeds.
    const host = fakeHost();
    const firstAppend = deferred<void>();
    vi.mocked(host.append)
      .mockReturnValueOnce(firstAppend.promise)
      .mockRejectedValueOnce(new Error('injected loss-health rejection'))
      .mockResolvedValue(undefined);
    host.startTrace = vi.fn(async () => undefined);
    host.heartbeat = vi.fn(async () => undefined);
    host.stopTrace = vi.fn(async () => undefined);
    const subject = recorder(host);
    await subject.start(START);

    subject.recordReactCommit(commit(100));
    subject.recordReactCommit(commit(101));
    subject.recordReactCommit(commit(102));
    await Promise.resolve();
    for (let timestampMs = 1; timestampMs <= 8; timestampMs += 1) {
      subject.recordReactCommit(commit(timestampMs));
    }

    firstAppend.resolve(undefined);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(250);
    await Promise.resolve();
    expect(subject.getSnapshot().persistenceDegraded).toBe(true);

    await subject.stop();

    const lossBatchCalls = vi
      .mocked(host.append)
      .mock.calls.map(([, ndjson]) => ndjson)
      .filter((ndjson) => ndjson.includes('records-dropped'));
    expect(lossBatchCalls).toHaveLength(2);
    expect(lossBatchCalls[1]).toBe(lossBatchCalls[0]);
    expect(host.finish).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({
        droppedCount: 3,
        losses: [
          { source: 'ts-pending-queue', count: 3, reported: 3 },
        ],
      }),
    );
  });

  it('ignores measurement calls while idle', () => {
    // This catches idle collection retaining data or arming persistence before
    // a native session exists.
    const host = fakeHost();
    const subject = recorder(host);

    subject.recordReactCommit(commit(1));
    subject.recordRenderFrame(frame(2));

    expect(subject.getSnapshot()).toMatchObject({
      status: 'idle',
      queuedRecordCount: 0,
      reactCommitCount: 0,
      renderFrameCount: 0,
    });
    expect(host.append).not.toHaveBeenCalled();
  });

  it('represents an unavailable host and never arms a memory-only recording', async () => {
    // This catches silently recording into an in-memory fallback when no native
    // persistence capability exists.
    const subject = recorder(undefined);
    expect(subject.getSnapshot()).toMatchObject({
      available: false,
      status: 'idle',
    });

    await subject.start(START);
    subject.recordReactCommit(commit(1));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(subject.getSnapshot()).toMatchObject({
      available: false,
      status: 'failed',
      path: null,
      queuedRecordCount: 0,
      error: 'Continuous profile recording is unavailable in this host.',
    });
  });
});
