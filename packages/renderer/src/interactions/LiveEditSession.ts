import type { OverlayOwner } from '@repo/engine/scene';

export type LiveEditCancelReason =
  | 'cancel'
  | 'pointer-loss'
  | 'escape'
  | 'target-deleted'
  | 'page-swap'
  | 'destroy';

export interface LiveEditProjection<TIntent, TSnapshot, TRead, TPlan, TMutation> {
  capture(read: TRead): TSnapshot;
  begin(owner: OverlayOwner, snapshot: TSnapshot): void;
  preview(owner: OverlayOwner, intent: TIntent): void;
  prepareCommit(intent: TIntent, snapshot: TSnapshot, latest: TRead): TPlan;
  applyCommit(plan: TPlan, mutation: TMutation): void | Promise<void>;
  release(owner: OverlayOwner): void;
}

export interface LiveEditSessionOptions<TIntent, TSnapshot, TRead, TPlan, TMutation> {
  readonly owner: OverlayOwner;
  readonly projection: LiveEditProjection<TIntent, TSnapshot, TRead, TPlan, TMutation>;
  readonly readLatest: () => TRead;
  /** Stable identity of the workspace/page target captured at begin. */
  readonly getCommitIdentity: () => unknown;
  readonly runAction: (
    label: string,
    action: (mutation: TMutation) => void | Promise<void>,
  ) => Promise<void>;
}

type SessionState = 'idle' | 'active' | 'committing' | 'finished';

export class LiveEditCommitTargetChangedError extends Error {
  constructor() {
    super('Live-edit commit target changed');
    this.name = 'LiveEditCommitTargetChangedError';
  }
}

/**
 * One-shot lifecycle for a live edit. The session owns terminal ordering only;
 * domain state lives in the injected projection and canonical writes live in
 * the injected logical-action port.
 */
export class LiveEditSession<TIntent, TSnapshot, TRead, TPlan, TMutation> {
  private readonly options: LiveEditSessionOptions<TIntent, TSnapshot, TRead, TPlan, TMutation>;
  private state: SessionState = 'idle';
  private snapshot: TSnapshot | undefined;
  private latestIntent: TIntent | undefined;
  private hasIntent = false;
  private terminalPromise: Promise<void> | null = null;
  private released = false;
  private commitIdentity: unknown;

  constructor(options: LiveEditSessionOptions<TIntent, TSnapshot, TRead, TPlan, TMutation>) {
    this.options = options;
  }

  begin(): void {
    if (this.state !== 'idle') throw new Error('LiveEditSession can only begin once');
    const read = this.options.readLatest();
    const snapshot = this.options.projection.capture(read);
    this.commitIdentity = this.options.getCommitIdentity();
    this.snapshot = snapshot;
    this.state = 'active';
    try {
      this.options.projection.begin(this.options.owner, snapshot);
    } catch (error) {
      this.finish();
      throw error;
    }
  }

  preview(intent: TIntent): void {
    if (this.state !== 'active') return;
    this.latestIntent = intent;
    this.hasIntent = true;
    this.options.projection.preview(this.options.owner, intent);
  }

  commit(label: string): Promise<void> {
    if (this.terminalPromise) return this.terminalPromise;
    if (this.state !== 'active') return Promise.resolve();
    if (!this.hasIntent) {
      this.finish();
      return Promise.resolve();
    }

    this.state = 'committing';
    const intent = this.latestIntent as TIntent;
    const snapshot = this.snapshot as TSnapshot;
    try {
      this.assertCurrentCommitIdentity();
      const plan = this.options.projection.prepareCommit(
        intent,
        snapshot,
        this.options.readLatest(),
      );
      this.terminalPromise = this.options
        .runAction(label, (mutation) => {
          this.assertCurrentCommitIdentity();
          return this.options.projection.applyCommit(plan, mutation);
        })
        .finally(() => this.finish());
    } catch (error) {
      this.finish();
      throw error;
    }
    return this.terminalPromise;
  }

  cancel(_reason: LiveEditCancelReason = 'cancel'): void {
    if (this.state === 'idle' || this.state === 'finished') return;
    this.finish();
  }

  private finish(): void {
    this.state = 'finished';
    if (this.released) return;
    this.released = true;
    this.options.projection.release(this.options.owner);
  }

  private assertCurrentCommitIdentity(): void {
    if (this.options.getCommitIdentity() !== this.commitIdentity) {
      throw new LiveEditCommitTargetChangedError();
    }
  }
}
