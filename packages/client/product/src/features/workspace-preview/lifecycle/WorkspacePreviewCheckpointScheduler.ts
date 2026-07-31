import type { WorkspaceId } from '@repo/workspace';
import { WORKSPACE_PREVIEW_IDLE_MS } from '../config';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerationResult,
  WorkspacePreviewGenerator,
} from '../generation/types';

export interface WorkspacePreviewTimers {
  setTimeout(callback: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

export interface WorkspacePreviewCheckpointSchedulerOptions {
  workspaceId: WorkspaceId;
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
  pending: boolean;
  retryAt: number | null;
}

/** Imperative, single-workspace checkpoint policy with no React state. */
export class WorkspacePreviewCheckpointScheduler {
  private readonly options: WorkspacePreviewCheckpointSchedulerOptions;
  private readonly now: () => number;
  private readonly timers: WorkspacePreviewTimers;
  private readonly state: WorkspaceScheduleState = {
    latest: null,
    sequence: 0,
    changedAt: 0,
    observation: Promise.resolve(),
    idleTimer: null,
    inFlight: null,
    pending: false,
    retryAt: null,
  };
  private captureAllowed = true;
  private disposed = false;

  constructor(options: WorkspacePreviewCheckpointSchedulerOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.timers = options.timers ?? {
      setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
      clearTimeout: (timer) => globalThis.clearTimeout(timer),
    };
  }

  documentChanged(checkpoint: WorkspacePreviewCheckpoint): void {
    if (checkpoint.snapshot.workspaceId !== this.options.workspaceId) {
      throw new Error('WorkspacePreviewCheckpointScheduler accepts one workspace only.');
    }
    if (this.disposed) return;
    this.state.latest = checkpoint;
    this.state.sequence += 1;
    this.state.changedAt = this.now();
    this.state.retryAt = null;
    const attempt = this.state.observation.then(() =>
      this.options.generator.markSnapshotStale(checkpoint),
    );
    // The barrier deliberately resolves after a rejected lightweight stale
    // write: a capture can re-mark it later, and no rejection leaks from an
    // event listener without an awaiting caller.
    this.state.observation = attempt.catch(() => undefined);
    this.schedule();
  }

  setCaptureAllowed(allowed: boolean): void {
    if (this.disposed || this.captureAllowed === allowed) return;
    this.captureAllowed = allowed;
    if (!allowed) this.clearTimer();
    else this.schedule();
  }

  /** Requests work but never waits for an export, GPU, or persistence promise. */
  flushBestEffort(): Promise<void> {
    if (!this.disposed && this.captureAllowed) this.startCapture(true);
    return Promise.resolve();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimer();
  }

  private schedule(): void {
    this.clearTimer();
    if (this.disposed || !this.captureAllowed || !this.state.latest) return;
    const idleDue = this.state.changedAt + WORKSPACE_PREVIEW_IDLE_MS;
    const retryDue = this.state.retryAt ?? 0;
    const delay = Math.max(0, idleDue - this.now(), retryDue - this.now());
    this.state.idleTimer = this.timers.setTimeout(() => this.startCapture(false), delay);
  }

  private startCapture(force: boolean): void {
    this.clearTimer();
    if (this.disposed || !this.captureAllowed || !this.state.latest) return;
    if (this.state.retryAt !== null && this.state.retryAt > this.now()) {
      this.schedule();
      return;
    }
    if (!force && this.state.changedAt + WORKSPACE_PREVIEW_IDLE_MS > this.now()) {
      this.schedule();
      return;
    }
    if (this.state.inFlight) {
      this.state.pending = true;
      return;
    }
    const checkpoint = this.state.latest;
    const sequence = this.state.sequence;
    const run = this.capture(checkpoint, sequence, force);
    this.state.inFlight = run;
  }

  private async capture(
    checkpoint: WorkspacePreviewCheckpoint,
    sequence: number,
    force: boolean,
  ): Promise<void> {
    let result: WorkspacePreviewGenerationResult | null = null;
    try {
      await this.state.observation;
      if ((!force && this.disposed) || !this.captureAllowed || this.state.sequence !== sequence) return;
      result = await this.options.generator.generateSnapshot(checkpoint);
      if (this.state.sequence === sequence) {
        this.state.retryAt = result.status === 'retry' ? result.retryAt : null;
      }
    } catch {
      // Future document observations and explicit repairs are retry paths.
    } finally {
      this.state.inFlight = null;
      const needsLatest = this.state.pending || this.state.sequence !== sequence;
      this.state.pending = false;
      if (!this.disposed && (needsLatest || result?.status === 'retry')) this.schedule();
    }
  }

  private clearTimer(): void {
    if (this.state.idleTimer !== null) this.timers.clearTimeout(this.state.idleTimer);
    this.state.idleTimer = null;
  }
}
