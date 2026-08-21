import {
  PAINT_BREAKDOWN_ZERO,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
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
  platform: 'macos',
  build: 'dev',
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
): ContinuousProfileRecorder {
  return new ContinuousProfileRecorder(host, {
    flushIntervalMs: 250,
    maxBatchRecords: 3,
    maxQueuedRecords: 5,
    nowUnixMs: () => 1_700_000_000_000,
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
    await Promise.resolve();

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
