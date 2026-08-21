import {
  isProfileRecordingTerminalError,
  type ProfileRecordingHost,
  type ProfileRecordingStart,
  type ProfileRecordingStop,
  type ProfileRecordingTerminalError,
} from '@/platform';
import {
  measurementRecord,
  serializeMeasurementBatch,
  type ProfileMeasurementSample,
  type ReactCommitSample,
} from './profileSessionRecords';
import type { ProfilerFrame } from './profilerReducers';

export type ProfileRecorderStatus =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'stopping'
  | 'failed';

export interface ProfileRecorderSnapshot {
  available: boolean;
  status: ProfileRecorderStatus;
  path: string | null;
  lastCompletedPath: string | null;
  persistenceDegraded: boolean;
  error: string | null;
  queuedRecordCount: number;
  reactCommitCount: number;
  renderFrameCount: number;
  droppedCount: number;
}

export interface ProfileRecorderOptions {
  flushIntervalMs?: number;
  maxBatchRecords?: number;
  maxQueuedRecords?: number;
  nowUnixMs?: () => number;
}

interface ResolvedProfileRecorderOptions {
  flushIntervalMs: number;
  maxBatchRecords: number;
  maxQueuedRecords: number;
  nowUnixMs: () => number;
}

interface SerializedRetryBatch {
  ndjson: string;
  lastSeq: number;
}

const DEFAULT_OPTIONS: ResolvedProfileRecorderOptions = {
  flushIntervalMs: 250,
  maxBatchRecords: 128,
  maxQueuedRecords: 1_024,
  nowUnixMs: Date.now,
};

const UNAVAILABLE_ERROR =
  'Continuous profile recording is unavailable in this host.';

function positiveInteger(value: number | undefined, fallback: number): number {
  return value === undefined ? fallback : Math.max(1, Math.floor(value));
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return String(error);
}

export class ContinuousProfileRecorder {
  private readonly host: ProfileRecordingHost | undefined;
  private readonly options: ResolvedProfileRecorderOptions;
  private readonly listeners = new Set<() => void>();
  private readonly pending: ProfileMeasurementSample[] = [];

  private status: ProfileRecorderStatus = 'idle';
  private sessionId: string | null = null;
  private path: string | null = null;
  private lastCompletedPath: string | null = null;
  private persistenceDegraded = false;
  private error: string | null = null;
  private acknowledgedSeq = 0;
  private reactCommitCount = 0;
  private renderFrameCount = 0;
  private droppedCount = 0;
  private unreportedDroppedCount = 0;
  private retryBatch: SerializedRetryBatch | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<boolean> | null = null;
  private earlyFlushScheduled = false;
  private snapshot: ProfileRecorderSnapshot;

  constructor(
    host: ProfileRecordingHost | undefined,
    options: ProfileRecorderOptions = {},
  ) {
    this.host = host;
    this.options = {
      flushIntervalMs: positiveInteger(
        options.flushIntervalMs,
        DEFAULT_OPTIONS.flushIntervalMs,
      ),
      maxBatchRecords: positiveInteger(
        options.maxBatchRecords,
        DEFAULT_OPTIONS.maxBatchRecords,
      ),
      maxQueuedRecords: positiveInteger(
        options.maxQueuedRecords,
        DEFAULT_OPTIONS.maxQueuedRecords,
      ),
      nowUnixMs: options.nowUnixMs ?? DEFAULT_OPTIONS.nowUnixMs,
    };
    this.snapshot = this.createSnapshot();
  }

  getSnapshot(): ProfileRecorderSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async start(start: ProfileRecordingStart): Promise<void> {
    if (
      this.status === 'starting' ||
      this.status === 'recording' ||
      this.status === 'stopping' ||
      this.sessionId !== null
    ) {
      throw new Error(`Cannot start profile recording while ${this.status}.`);
    }

    if (!this.host) {
      this.status = 'failed';
      this.error = UNAVAILABLE_ERROR;
      this.publishSnapshot();
      return;
    }

    this.resetSession();
    this.status = 'starting';
    this.publishSnapshot();

    try {
      const session = await this.host.begin(start);
      this.sessionId = session.sessionId;
      this.path = session.path;
      this.status = 'recording';
      this.interval = setInterval(() => {
        // UI observers sample at a fixed cadence even while an append remains
        // in flight. Measurement callbacks and size-triggered microtasks never
        // schedule React work themselves.
        this.publishSnapshot();
        void this.flushOne();
      }, this.options.flushIntervalMs);
    } catch (error) {
      this.status = 'failed';
      this.error = errorMessage(error);
    }

    this.publishSnapshot();
  }

  recordReactCommit(sample: ReactCommitSample): void {
    if (this.status !== 'recording') return;
    this.reactCommitCount += 1;
    this.enqueue(sample);
  }

  recordRenderFrame(frame: ProfilerFrame): void {
    if (this.status !== 'recording') return;
    this.renderFrameCount += 1;
    this.enqueue({
      kind: 'render-frame',
      timestampMs: frame.timestampMs,
      frame,
    });
  }

  async stop(): Promise<void> {
    if (
      this.status !== 'recording' &&
      !(this.status === 'failed' && this.sessionId !== null)
    )
      return;

    this.status = 'stopping';
    this.clearInterval();
    this.publishSnapshot();

    if (!(await this.drain())) {
      this.status = 'failed';
      this.publishSnapshot();
      return;
    }

    const host = this.host;
    const sessionId = this.sessionId;
    if (!host || !sessionId) {
      this.status = 'failed';
      this.error = UNAVAILABLE_ERROR;
      this.publishSnapshot();
      return;
    }

    const stop: ProfileRecordingStop = {
      finishedAtUnixMs: this.options.nowUnixMs(),
      seq: this.acknowledgedSeq,
      reactCommitCount: this.reactCommitCount,
      renderFrameCount: this.renderFrameCount,
      droppedCount: this.droppedCount,
    };

    try {
      this.lastCompletedPath = await host.finish(sessionId, stop);
      this.status = 'idle';
      this.sessionId = null;
      this.path = null;
      this.error = null;
      this.persistenceDegraded = false;
    } catch (error) {
      if (isProfileRecordingTerminalError(error)) {
        this.releaseTerminalSession(error);
      } else {
        this.status = 'failed';
        this.error = errorMessage(error);
      }
    }

    this.publishSnapshot();
  }

  private enqueue(sample: ProfileMeasurementSample): void {
    this.pending.push(sample);
    // React can invoke several nested Profiler boundaries for one commit. Do
    // not notify the external store here: the cadence/size flush publishes the
    // accumulated counters without scheduling React work per sample.
    if (this.pending.length > this.options.maxQueuedRecords) {
      const overflow = this.pending.length - this.options.maxQueuedRecords;
      this.pending.splice(0, overflow);
      this.droppedCount += overflow;
      this.unreportedDroppedCount += overflow;
    }

    if (this.pending.length >= this.options.maxBatchRecords) {
      this.requestEarlyFlush();
    }
  }

  private requestEarlyFlush(): void {
    if (this.earlyFlushScheduled) return;
    this.earlyFlushScheduled = true;
    void Promise.resolve().then(() => {
      this.earlyFlushScheduled = false;
      void this.flushOne();
    });
  }

  private flushOne(): Promise<boolean> {
    if (this.inFlight) return this.inFlight;
    if (!this.host || !this.sessionId) return Promise.resolve(false);
    if (this.status !== 'recording' && this.status !== 'stopping')
      return Promise.resolve(false);

    const batch = this.retryBatch ?? this.prepareBatch();
    if (!batch) return Promise.resolve(true);
    this.retryBatch = batch;

    const append = this.append(batch);
    this.inFlight = append;
    void append.finally(() => {
      if (this.inFlight === append) this.inFlight = null;
    });
    return append;
  }

  private prepareBatch(): SerializedRetryBatch | null {
    const samples: ProfileMeasurementSample[] = [];
    if (this.unreportedDroppedCount > 0) {
      samples.push({
        kind: 'records-dropped',
        timestampMs: performance.now(),
        source: 'pending-queue',
        count: this.unreportedDroppedCount,
      });
      this.unreportedDroppedCount = 0;
    }

    const available = this.options.maxBatchRecords - samples.length;
    if (available > 0) samples.push(...this.pending.splice(0, available));
    if (samples.length === 0) return null;

    const records = samples.map((sample, index) =>
      measurementRecord(
        this.sessionId!,
        this.acknowledgedSeq + index + 1,
        sample,
      ),
    );
    return {
      ndjson: serializeMeasurementBatch(records),
      lastSeq: this.acknowledgedSeq + records.length,
    };
  }

  private async append(batch: SerializedRetryBatch): Promise<boolean> {
    try {
      await this.host!.append(this.sessionId!, batch.ndjson);
      const recoveredPersistence =
        this.persistenceDegraded || this.error !== null;
      if (this.retryBatch === batch) this.retryBatch = null;
      this.acknowledgedSeq = batch.lastSeq;
      this.persistenceDegraded = false;
      this.error = null;
      if (recoveredPersistence) this.publishSnapshot();
      return true;
    } catch (error) {
      if (isProfileRecordingTerminalError(error)) {
        this.releaseTerminalSession(error);
        this.publishSnapshot();
        return false;
      }
      this.persistenceDegraded = true;
      this.error = errorMessage(error);
      this.publishSnapshot();
      return false;
    }
  }

  private async drain(): Promise<boolean> {
    const activeAppend = this.inFlight;
    if (activeAppend) {
      await activeAppend;
      if (this.inFlight === activeAppend) this.inFlight = null;
    }
    if (this.sessionId === null) return false;

    while (
      this.retryBatch ||
      this.pending.length > 0 ||
      this.unreportedDroppedCount > 0
    ) {
      if (!(await this.flushOne())) return false;
    }
    return true;
  }

  private releaseTerminalSession(error: ProfileRecordingTerminalError): void {
    this.clearInterval();
    this.lastCompletedPath = this.path ?? this.lastCompletedPath;
    this.sessionId = null;
    this.path = null;
    this.pending.length = 0;
    this.retryBatch = null;
    this.unreportedDroppedCount = 0;
    this.earlyFlushScheduled = false;
    this.status = 'failed';
    this.persistenceDegraded = false;
    this.error = errorMessage(error);
  }

  private resetSession(): void {
    this.clearInterval();
    this.pending.length = 0;
    this.sessionId = null;
    this.path = null;
    this.persistenceDegraded = false;
    this.error = null;
    this.acknowledgedSeq = 0;
    this.reactCommitCount = 0;
    this.renderFrameCount = 0;
    this.droppedCount = 0;
    this.unreportedDroppedCount = 0;
    this.retryBatch = null;
    this.inFlight = null;
    this.earlyFlushScheduled = false;
  }

  private clearInterval(): void {
    if (this.interval === null) return;
    clearInterval(this.interval);
    this.interval = null;
  }

  private createSnapshot(): ProfileRecorderSnapshot {
    return {
      available: this.host !== undefined,
      status: this.status,
      path: this.path,
      lastCompletedPath: this.lastCompletedPath,
      persistenceDegraded: this.persistenceDegraded,
      error: this.error,
      queuedRecordCount: this.pending.length,
      reactCommitCount: this.reactCommitCount,
      renderFrameCount: this.renderFrameCount,
      droppedCount: this.droppedCount,
    };
  }

  private publishSnapshot(): void {
    this.snapshot = this.createSnapshot();
    for (const listener of this.listeners) listener();
  }
}
