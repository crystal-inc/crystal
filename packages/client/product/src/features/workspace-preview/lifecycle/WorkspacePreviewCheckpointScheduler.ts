import { WORKSPACE_PREVIEW_IDLE_MS } from '../config';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerationResult,
  WorkspacePreviewGenerator,
} from '../generation/types';
import { debugWorkspacePreview } from '../debug';

export interface WorkspacePreviewTimers {
  setTimeout(
    callback: () => void,
    delayMs: number,
  ): ReturnType<typeof setTimeout>;
  clearTimeout(timer: ReturnType<typeof setTimeout>): void;
}

export interface WorkspacePreviewCheckpointSchedulerOptions {
  generator: WorkspacePreviewGenerator;
  /**
   * Materialize the render payload for whatever state the document is in NOW.
   *
   * Owning this instead of accepting checkpoints from the caller is what keeps
   * the expensive serialization off the observation path, and it makes feeding
   * one scheduler another document's state structurally impossible.
   */
  captureCheckpoint(): WorkspacePreviewCheckpoint;
  now?: () => number;
  timers?: WorkspacePreviewTimers;
}

/**
 * Imperative, single-workspace checkpoint policy with no React state.
 *
 * Observations are cheap revision strings and never touch storage: the document
 * moves on every keystroke and every layout frame, so anything proportional to
 * the document, or any I/O, belongs behind the idle window, not here.
 */
export class WorkspacePreviewCheckpointScheduler {
  private readonly generator: WorkspacePreviewGenerator;
  private captureCheckpoint: (() => WorkspacePreviewCheckpoint) | null;
  private readonly now: () => number;
  private readonly timers: WorkspacePreviewTimers;
  private latestRevision: string | null = null;
  private changedAt = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private pendingFinalCheckpoint: WorkspacePreviewCheckpoint | null = null;
  private retryAt: number | null = null;
  private captureAllowed = true;
  private disposed = false;

  constructor(options: WorkspacePreviewCheckpointSchedulerOptions) {
    this.generator = options.generator;
    this.captureCheckpoint = options.captureCheckpoint;
    this.now = options.now ?? Date.now;
    this.timers = options.timers ?? {
      setTimeout: (callback, delayMs) =>
        globalThis.setTimeout(callback, delayMs),
      clearTimeout: (timer) => globalThis.clearTimeout(timer),
    };
  }

  documentChanged(revision: string): void {
    if (this.disposed) return;
    this.latestRevision = revision;
    this.changedAt = this.now();
    this.retryAt = null;
    this.schedule();
  }

  setCaptureAllowed(allowed: boolean): void {
    if (this.disposed || this.captureAllowed === allowed) return;
    this.captureAllowed = allowed;
    if (!allowed) this.clearTimer();
    else this.schedule();
  }

  /**
   * Request work immediately and return without waiting for an export, a GPU or
   * a persistence promise.
   *
   * This deliberately ignores `captureAllowed`: the browser fires
   * `visibilitychange` → hidden BEFORE `pagehide`, so a teardown flush that
   * respected the flag could never run.
   */
  flushBestEffort(): Promise<void> {
    if (!this.disposed) this.startCapture(true);
    return Promise.resolve();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // The final checkpoint can outlive the editor. Its generator needs the
    // captured identity or bytes, never the closure over the old document.
    this.captureCheckpoint = null;
    this.clearTimer();
  }

  private schedule(): void {
    this.clearTimer();
    if (this.disposed || !this.captureAllowed || this.latestRevision === null)
      return;
    const now = this.now();
    const delay = Math.max(
      0,
      this.changedAt + WORKSPACE_PREVIEW_IDLE_MS - now,
      (this.retryAt ?? 0) - now,
    );
    this.idleTimer = this.timers.setTimeout(
      () => this.startCapture(false),
      delay,
    );
  }

  private startCapture(force: boolean): void {
    this.clearTimer();
    // A forced flush is the teardown path: it outlives `dispose` and ignores the
    // visibility gate, but there is still nothing to capture before the first
    // observation.
    const revision = this.latestRevision;
    if (revision === null) return;
    if (!force && (this.disposed || !this.captureAllowed)) return;
    if (!force && this.retryAt !== null && this.retryAt > this.now()) {
      this.schedule();
      return;
    }
    if (!force && this.changedAt + WORKSPACE_PREVIEW_IDLE_MS > this.now()) {
      this.schedule();
      return;
    }
    if (this.inFlight) {
      if (force) {
        try {
          this.pendingFinalCheckpoint = this.captureCheckpoint?.() ?? null;
        } catch {
          // Best effort: a workspace already being torn down may be unreadable.
        }
      }
      return;
    }
    this.inFlight = true;
    void this.capture(revision, force);
  }

  private async capture(
    observedRevision: string,
    bypassMinInterval: boolean,
    checkpoint?: WorkspacePreviewCheckpoint,
  ): Promise<void> {
    let result: WorkspacePreviewGenerationResult | null = null;
    let captured = checkpoint ?? null;
    try {
      captured ??= this.captureCheckpoint?.() ?? null;
      if (!captured) return;
      result = await (bypassMinInterval
        ? this.generator.generateSnapshot(captured, {
            bypassMinInterval: true,
          })
        : this.generator.generateSnapshot(captured));
      this.retryAt = result.status === 'retry' ? result.retryAt : null;
    } catch (error) {
      debugWorkspacePreview('checkpoint.failed', {
        phase: captured ? 'generate' : 'capture',
        sourceRevision: captured?.snapshot.revision ?? observedRevision,
        error: error instanceof Error ? error.message : String(error),
      });
      // Future document observations and explicit repairs are the retry paths.
    } finally {
      this.inFlight = false;
      const pendingFinalCheckpoint = this.pendingFinalCheckpoint;
      this.pendingFinalCheckpoint = null;
      if (pendingFinalCheckpoint) {
        this.inFlight = true;
        void this.capture(
          pendingFinalCheckpoint.snapshot.revision,
          true,
          pendingFinalCheckpoint,
        );
      } else {
        // The document may have moved while the capture ran, which makes the
        // bytes we just committed stale by construction.
        const moved = this.latestRevision !== observedRevision;
        if (!this.disposed && (moved || result?.status === 'retry'))
          this.schedule();
      }
    }
  }

  private clearTimer(): void {
    if (this.idleTimer !== null) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }
}
