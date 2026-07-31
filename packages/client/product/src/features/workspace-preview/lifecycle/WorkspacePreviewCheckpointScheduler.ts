import {
  WORKSPACE_PREVIEW_IDLE_MS,
  WORKSPACE_PREVIEW_MIN_INTERVAL_MS,
} from '../config';
import type { WorkspacePreviewCheckpoint, WorkspacePreviewGenerator } from '../generation/types';

export interface WorkspacePreviewTimers {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

export interface WorkspacePreviewCheckpointSchedulerOptions {
  generator: WorkspacePreviewGenerator;
  now?: () => number;
  timers?: WorkspacePreviewTimers;
}

interface WorkspaceScheduleState {
  latest: WorkspacePreviewCheckpoint | null;
  sequence: number;
  changedAt: number;
  observation: Promise<void>;
  idleTimer: ReturnType<typeof setTimeout> | null;
  inFlight: Promise<void> | null;
  lastSuccessAt: number | null;
  pending: boolean;
}

/** Imperative checkpoint policy; it has no React state and no browser globals. */
export class WorkspacePreviewCheckpointScheduler {
  private readonly now: () => number;
  private readonly timers: WorkspacePreviewTimers;
  private readonly states = new Map<string, WorkspaceScheduleState>();
  private captureAllowed = true;
  private disposed = false;

  constructor(private readonly options: WorkspacePreviewCheckpointSchedulerOptions) {
    this.now = options.now ?? Date.now;
    this.timers = options.timers ?? {
      setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
      clearTimeout: (timer) => globalThis.clearTimeout(timer),
    };
  }

  documentChanged(checkpoint: WorkspacePreviewCheckpoint): void {
    if (this.disposed) return;
    const state = this.stateFor(checkpoint.snapshot.workspaceId);
    state.latest = checkpoint;
    state.sequence += 1;
    state.changedAt = this.now();
    state.observation = state.observation.catch(() => undefined).then(() => this.options.generator.markSnapshotStale(checkpoint));
    this.schedule(state, checkpoint.snapshot.workspaceId);
  }

  setCaptureAllowed(allowed: boolean): void {
    if (this.disposed || this.captureAllowed === allowed) return;
    this.captureAllowed = allowed;
    for (const [workspaceId, state] of this.states) {
      if (!allowed) this.clearTimer(state);
      else this.schedule(state, workspaceId);
    }
  }

  /** Starts a current job if possible but never waits for renderer/GPU completion. */
  flushBestEffort(): Promise<void> {
    if (this.disposed || !this.captureAllowed) return Promise.resolve();
    for (const [workspaceId, state] of this.states) this.startCapture(state, workspaceId, true);
    return Promise.resolve();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.states.values()) this.clearTimer(state);
  }

  private stateFor(workspaceId: string): WorkspaceScheduleState {
    let state = this.states.get(workspaceId);
    if (!state) {
      state = { latest: null, sequence: 0, changedAt: 0, observation: Promise.resolve(), idleTimer: null, inFlight: null, lastSuccessAt: null, pending: false };
      this.states.set(workspaceId, state);
    }
    return state;
  }

  private schedule(state: WorkspaceScheduleState, workspaceId: string): void {
    this.clearTimer(state);
    if (this.disposed || !this.captureAllowed || !state.latest) return;
    const idleDue = state.changedAt + WORKSPACE_PREVIEW_IDLE_MS;
    const intervalDue = state.lastSuccessAt === null ? 0 : state.lastSuccessAt + WORKSPACE_PREVIEW_MIN_INTERVAL_MS;
    const delay = Math.max(0, idleDue - this.now(), intervalDue - this.now());
    state.idleTimer = this.timers.setTimeout(() => this.startCapture(state, workspaceId, false), delay);
  }

  private startCapture(state: WorkspaceScheduleState, workspaceId: string, force: boolean): void {
    this.clearTimer(state);
    if (this.disposed || !this.captureAllowed || !state.latest) return;
    const intervalDue = state.lastSuccessAt === null ? 0 : state.lastSuccessAt + WORKSPACE_PREVIEW_MIN_INTERVAL_MS;
    if (intervalDue > this.now()) {
      this.schedule(state, workspaceId);
      return;
    }
    if (state.inFlight) {
      state.pending = true;
      return;
    }
    const checkpoint = state.latest;
    const sequence = state.sequence;
    const run = (async () => {
      try {
        await state.observation;
        // A flush begins this job before route teardown. Let that one request
        // finish its lease/CAS path even if dispose follows synchronously;
        // ordinary idle work remains cancelled by dispose.
        if ((!force && this.disposed) || !this.captureAllowed || state.sequence !== sequence) return;
        const result = await this.options.generator.generateSnapshot(checkpoint, this.now());
        if (result === 'committed') state.lastSuccessAt = this.now();
      } catch {
        // A later checkpoint (or explicit repair) may retry. A failed derived
        // image must never block the editor's next checkpoint.
      } finally {
        state.inFlight = null;
        const needsLatest = state.pending || state.sequence !== sequence;
        state.pending = false;
        if (needsLatest && !this.disposed) this.schedule(state, workspaceId);
      }
    })();
    state.inFlight = run;
  }

  private clearTimer(state: WorkspaceScheduleState): void {
    if (state.idleTimer !== null) this.timers.clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}
