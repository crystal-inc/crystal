import type { OverlayOwner } from '@repo/engine/scene';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';

export type LiveEditCancelReason =
  | 'cancel'
  | 'pointer-loss'
  | 'target-deleted'
  | 'page-swap'
  | 'destroy';

export interface LiveEditProjection<
  TIntent,
  TSnapshot,
  TRead,
  TPlan,
  TMutation,
> {
  capture(read: TRead): TSnapshot;
  begin(owner: OverlayOwner, snapshot: TSnapshot): void;
  preview(owner: OverlayOwner, intent: TIntent): void;
  previewBatch?(owner: OverlayOwner, intents: readonly TIntent[]): void;
  prepareCommit(intent: TIntent, snapshot: TSnapshot, latest: TRead): TPlan;
  /** Commit semantics for a projection that consumes one coherent batch. */
  prepareBatchCommit?(
    intents: readonly TIntent[],
    snapshot: TSnapshot,
    latest: TRead,
  ): TPlan;
  /** Return false when planning proved the gesture has no document effect. */
  shouldCommit?(plan: TPlan): boolean;
  applyCommit(plan: TPlan, mutation: TMutation): void | Promise<void>;
  afterCommit?(plan: TPlan): void;
  release(owner: OverlayOwner): void;
}

export interface LiveEditSessionOptions<
  TIntent,
  TSnapshot,
  TRead,
  TPlan,
  TMutation,
> {
  readonly owner: OverlayOwner;
  readonly projection: LiveEditProjection<
    TIntent,
    TSnapshot,
    TRead,
    TPlan,
    TMutation
  >;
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
  private readonly debugId = devTraceId('live-edit');
  private readonly options: LiveEditSessionOptions<
    TIntent,
    TSnapshot,
    TRead,
    TPlan,
    TMutation
  >;
  private state: SessionState = 'idle';
  private snapshot: TSnapshot | undefined;
  private latestIntent: TIntent | undefined;
  private latestBatch: readonly TIntent[] | null = null;
  private hasIntent = false;
  private terminalPromise: Promise<void> | null = null;
  private released = false;
  private commitIdentity: unknown;

  constructor(
    options: LiveEditSessionOptions<
      TIntent,
      TSnapshot,
      TRead,
      TPlan,
      TMutation
    >,
  ) {
    this.options = options;
    devTrace('live-edit.created', () => ({
      sessionId: this.debugId,
      owner: String(options.owner),
      projection: devTraceObjectId(options.projection as object, 'projection'),
    }));
  }

  begin(): void {
    devTrace('live-edit.begin.requested', () => ({
      sessionId: this.debugId,
      state: this.state,
    }));
    if (this.state !== 'idle')
      throw new Error('LiveEditSession can only begin once');
    const read = this.options.readLatest();
    const snapshot = this.options.projection.capture(read);
    this.commitIdentity = this.options.getCommitIdentity();
    this.snapshot = snapshot;
    this.state = 'active';
    devTrace('live-edit.begin.captured', () => ({
      sessionId: this.debugId,
      read: devTraceObjectId(read as object, 'graph'),
      commitIdentity: this.identityForDebug(this.commitIdentity),
    }));
    try {
      this.options.projection.begin(this.options.owner, snapshot);
      devTrace('live-edit.begin.resolved', () => ({ sessionId: this.debugId }));
    } catch (error) {
      devTrace('live-edit.begin.rejected', () => ({
        sessionId: this.debugId,
        error,
      }));
      this.finish();
      throw error;
    }
  }

  preview(intent: TIntent): void {
    if (this.state !== 'active') {
      devTrace('live-edit.preview-ignored', () => ({
        sessionId: this.debugId,
        state: this.state,
      }));
      return;
    }
    const wasFirstIntent = !this.hasIntent;
    this.options.projection.preview(this.options.owner, intent);
    // A projection may reject an invalid semantic intent. It only becomes the
    // committable latest value after preview accepted it successfully.
    this.latestIntent = intent;
    this.latestBatch = null;
    this.hasIntent = true;
    if (wasFirstIntent) {
      devTrace('live-edit.preview-first', () => ({ sessionId: this.debugId }));
    }
  }

  previewBatch(intents: readonly TIntent[]): void {
    if (this.state !== 'active' || intents.length === 0) return;
    const wasFirstIntent = !this.hasIntent;
    const previewBatch = this.options.projection.previewBatch;
    if (previewBatch) {
      if (!this.options.projection.prepareBatchCommit) {
        throw new Error(
          'A batch live-edit projection must define prepareBatchCommit',
        );
      }
      previewBatch.call(this.options.projection, this.options.owner, intents);
      this.latestBatch = [...intents];
    } else {
      for (const intent of intents) {
        this.options.projection.preview(this.options.owner, intent);
      }
      this.latestBatch = null;
    }
    this.latestIntent = intents[intents.length - 1];
    this.hasIntent = true;
    if (wasFirstIntent) {
      devTrace('live-edit.preview-first', () => ({ sessionId: this.debugId }));
    }
  }

  commit(label: string): Promise<void> {
    devTrace('live-edit.commit.requested', () => ({
      sessionId: this.debugId,
      label,
      state: this.state,
      hasIntent: this.hasIntent,
      hasTerminalPromise: this.terminalPromise !== null,
      capturedIdentity: this.identityForDebug(this.commitIdentity),
      currentIdentity: this.identityForDebug(this.options.getCommitIdentity()),
    }));
    if (this.terminalPromise) return this.terminalPromise;
    if (this.state !== 'active') return Promise.resolve();
    if (!this.hasIntent) {
      devTrace('live-edit.commit-without-intent', () => ({
        sessionId: this.debugId,
        label,
      }));
      this.finish();
      return Promise.resolve();
    }

    this.state = 'committing';
    const intent = this.latestIntent as TIntent;
    const snapshot = this.snapshot as TSnapshot;
    try {
      this.assertCurrentCommitIdentity();
      const latest = this.options.readLatest();
      const plan =
        this.latestBatch === null
          ? this.options.projection.prepareCommit(intent, snapshot, latest)
          : this.options.projection.prepareBatchCommit!(
              this.latestBatch,
              snapshot,
              latest,
            );
      devTrace('live-edit.plan-prepared', () => ({
        sessionId: this.debugId,
        label,
      }));
      if (this.options.projection.shouldCommit?.(plan) === false) {
        devTrace('live-edit.commit-skipped-noop', () => ({
          sessionId: this.debugId,
          label,
        }));
        this.terminalPromise = Promise.resolve()
          .then(() => this.options.projection.afterCommit?.(plan))
          .finally(() => this.finish());
        return this.terminalPromise;
      }
      this.terminalPromise = this.options
        .runAction(label, (mutation) => {
          devTrace('live-edit.action-entered', () => ({
            sessionId: this.debugId,
            label,
            currentIdentity: this.identityForDebug(
              this.options.getCommitIdentity(),
            ),
            mutation: devTraceObjectId(mutation as object, 'mutation'),
          }));
          this.assertCurrentCommitIdentity();
          return this.options.projection.applyCommit(plan, mutation);
        })
        .then(
          () => {
            devTrace('live-edit.action-resolved', () => ({
              sessionId: this.debugId,
              label,
            }));
            this.options.projection.afterCommit?.(plan);
          },
          (error) => {
            devTrace('live-edit.action-rejected', () => ({
              sessionId: this.debugId,
              label,
              error,
            }));
            throw error;
          },
        )
        .finally(() => this.finish());
    } catch (error) {
      devTrace('live-edit.commit-setup-rejected', () => ({
        sessionId: this.debugId,
        label,
        error,
      }));
      this.finish();
      throw error;
    }
    return this.terminalPromise;
  }

  cancel(reason: LiveEditCancelReason = 'cancel'): void {
    devTrace('live-edit.cancel', () => ({
      sessionId: this.debugId,
      reason,
      state: this.state,
    }));
    if (this.state === 'finished') return;
    this.finish();
  }

  private finish(): void {
    devTrace('live-edit.finish', () => ({
      sessionId: this.debugId,
      previousState: this.state,
      alreadyReleased: this.released,
    }));
    this.state = 'finished';
    if (this.released) return;
    this.released = true;
    this.options.projection.release(this.options.owner);
    devTrace('live-edit.released', () => ({ sessionId: this.debugId }));
  }

  private assertCurrentCommitIdentity(): void {
    const currentIdentity = this.options.getCommitIdentity();
    if (currentIdentity !== this.commitIdentity) {
      devTrace('live-edit.identity-mismatch', () => ({
        sessionId: this.debugId,
        capturedIdentity: this.identityForDebug(this.commitIdentity),
        currentIdentity: this.identityForDebug(currentIdentity),
      }));
      throw new LiveEditCommitTargetChangedError();
    }
  }

  private identityForDebug(value: unknown): unknown {
    return value !== null &&
      (typeof value === 'object' || typeof value === 'function')
      ? devTraceObjectId(value as object, 'identity')
      : value;
  }
}
