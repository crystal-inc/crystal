export type ExportStepHandle = number | ReturnType<typeof setTimeout>;

export interface ExportStepSchedulerPlatform {
  isHidden(): boolean;
  requestFrame(callback: () => void): ExportStepHandle;
  cancelFrame(id: ExportStepHandle): void;
  setTask(callback: () => void): ExportStepHandle;
  clearTask(id: ExportStepHandle): void;
  subscribeVisibilityChange(listener: () => void): () => void;
}

type PendingStep = {
  readonly kind: 'frame' | 'task';
  readonly id: ExportStepHandle;
  readonly run: () => void;
};

function browserPlatform(): ExportStepSchedulerPlatform {
  const doc = globalThis.document;
  const requestFrame = globalThis.requestAnimationFrame;
  const cancelFrame = globalThis.cancelAnimationFrame;
  return {
    isHidden: () => doc?.hidden ?? true,
    requestFrame: (callback) =>
      requestFrame?.(callback) ?? setTimeout(callback, 0),
    cancelFrame: (id) => {
      if (cancelFrame && typeof id === 'number') cancelFrame(id);
      else clearTimeout(id);
    },
    setTask: (callback) => setTimeout(callback, 0),
    clearTask: (id) => clearTimeout(id),
    subscribeVisibilityChange(listener) {
      doc?.addEventListener('visibilitychange', listener);
      return () => doc?.removeEventListener('visibilitychange', listener);
    },
  };
}

export class ExportStepScheduler {
  private pending: PendingStep | null = null;
  private disposed = false;
  private readonly unsubscribe: () => void;
  private readonly platform: ExportStepSchedulerPlatform;

  constructor(platform: ExportStepSchedulerPlatform = browserPlatform()) {
    this.platform = platform;
    this.unsubscribe = platform.subscribeVisibilityChange(
      this.onVisibilityChange,
    );
  }

  schedule(run: () => void): void {
    if (this.disposed || this.pending) return;
    this.pending = this.createPending(run);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPending();
    this.unsubscribe();
  }

  private createPending(run: () => void): PendingStep {
    const kind = this.platform.isHidden() ? 'task' : 'frame';
    const callback = (): void => {
      this.pending = null;
      if (!this.disposed) run();
    };
    const id =
      kind === 'task'
        ? this.platform.setTask(callback)
        : this.platform.requestFrame(callback);
    return { kind, id, run };
  }

  private cancelPending(): (() => void) | null {
    const pending = this.pending;
    if (!pending) return null;
    this.pending = null;
    if (pending.kind === 'task') this.platform.clearTask(pending.id);
    else this.platform.cancelFrame(pending.id);
    return pending.run;
  }

  private readonly onVisibilityChange = (): void => {
    const pending = this.pending;
    if (!pending) return;
    const requiredKind = this.platform.isHidden() ? 'task' : 'frame';
    if (pending.kind === requiredKind) return;
    const run = this.cancelPending();
    if (run && !this.disposed) this.pending = this.createPending(run);
  };
}
