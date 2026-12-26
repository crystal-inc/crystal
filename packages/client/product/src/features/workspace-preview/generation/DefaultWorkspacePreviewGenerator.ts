import type {
  WorkspaceId,
  WorkspaceRef,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { workspacePreviewBackgroundColor } from '../workspacePreviewBackground';
import type { Theme } from '@/shared/types/theme';
import {
  WORKSPACE_PREVIEW_FILL_RATIO,
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_IDLE_MS,
  WORKSPACE_PREVIEW_LEASE_MS,
  WORKSPACE_PREVIEW_MAX_SCALE,
  WORKSPACE_PREVIEW_MIN_INTERVAL_MS,
  WORKSPACE_PREVIEW_PRESET,
  WORKSPACE_PREVIEW_REPAIR_CONCURRENCY,
  workspacePreviewRendererVersion,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerationOptions,
  WorkspacePreviewGenerationResult,
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './types';
import { debugWorkspacePreview } from '../debug';
import { canReplicateForPreview } from '../automaticPreviewBudget';
import { workspacePreviewCheckpoint } from './workspacePreviewCheckpoint';

export interface DefaultWorkspacePreviewGeneratorOptions {
  repository: WorkspacePreviewRepository;
  renderer: WorkspacePreviewRenderer;
  source: WorkspacePreviewSource;
  reference: (workspaceId: WorkspaceId) => WorkspaceRef;
  now?: () => number;
  getTheme?: () => Theme;
}

/** Coordinates durable preview CAS work, without owning browser event policy. */
export class DefaultWorkspacePreviewGenerator implements WorkspacePreviewGenerator {
  private readonly options: DefaultWorkspacePreviewGeneratorOptions;
  private readonly now: () => number;
  private readonly getTheme: () => Theme;
  private readonly repairs = new RepairQueue(
    WORKSPACE_PREVIEW_REPAIR_CONCURRENCY,
  );
  private readonly controller = new AbortController();
  private closePromise: Promise<void> | null = null;

  constructor(options: DefaultWorkspacePreviewGeneratorOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.getTheme = options.getTheme ?? (() => 'dark');
  }

  /**
   * Aim the durable manifest at `checkpoint` and render it when nothing
   * persisted says otherwise.
   *
   * Restating the target is part of generating, not a separate observation
   * step: `beginGeneration` only issues a lease for the manifest's current
   * target, so the two have to move together anyway. `markStale` is idempotent
   * and returns the manifest it settled on, which is exactly the state the
   * persisted-outcome checks need, so aiming and reading are one round trip.
   */
  async generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
    options: WorkspacePreviewGenerationOptions = {},
  ): Promise<WorkspacePreviewGenerationResult> {
    if (this.closePromise) {
      throw new Error('Workspace preview generator is closed.');
    }
    const workspaceId = checkpoint.snapshot.workspaceId as WorkspaceId;
    const observedAt = this.now();
    const theme = this.getTheme();
    const manifest = await this.options.repository.markStale({
      workspaceId,
      sourceRevision: checkpoint.snapshot.revision,
      firstPageId: checkpoint.firstPageId,
      rendererVersion: workspacePreviewRendererVersion(theme),
      preset: WORKSPACE_PREVIEW_PRESET,
      width: WORKSPACE_PREVIEW_WIDTH,
      height: WORKSPACE_PREVIEW_HEIGHT,
      at: observedAt,
    });
    const persistedResult = this.persistedResult(
      manifest,
      checkpoint,
      observedAt,
      options.bypassMinInterval === true,
    );
    if (persistedResult) return persistedResult;

    const leaseAt = this.now();
    const lease = await this.options.repository.beginGeneration({
      workspaceId,
      sourceRevision: checkpoint.snapshot.revision,
      firstPageId: checkpoint.firstPageId,
      at: leaseAt,
      leaseMs: WORKSPACE_PREVIEW_LEASE_MS,
    });
    debugWorkspacePreview('repository.lease', {
      workspaceId,
      acquired: lease !== null,
      sourceRevision: checkpoint.snapshot.revision,
      expiresAt: lease?.expiresAt ?? null,
    });
    if (!lease) {
      const blockedAt = this.now();
      const current = await this.options.repository.getManifest(
        workspaceId,
        blockedAt,
      );
      return (
        this.persistedResult(
          current,
          checkpoint,
          blockedAt,
          options.bypassMinInterval === true,
        ) ?? {
          status: 'retry',
          retryAt: blockedAt + WORKSPACE_PREVIEW_IDLE_MS,
        }
      );
    }

    try {
      const asset = await this.options.renderer.render({
        snapshot: checkpoint.snapshot,
        ...(checkpoint.imageReader
          ? { imageReader: checkpoint.imageReader }
          : {}),
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        fillRatio: WORKSPACE_PREVIEW_FILL_RATIO,
        maxScale: WORKSPACE_PREVIEW_MAX_SCALE,
        background: workspacePreviewBackgroundColor(theme),
      });
      const committed = await this.options.repository.commitGeneration({
        lease,
        asset,
        at: Math.max(this.now(), leaseAt),
      });
      debugWorkspacePreview('repository.commit', {
        workspaceId,
        committed: committed !== null,
        sourceRevision: checkpoint.snapshot.revision,
        status: committed?.status ?? 'superseded',
        hasReference: Boolean(committed?.reference),
      });
      return committed ? { status: 'committed' } : { status: 'superseded' };
    } catch (error) {
      debugWorkspacePreview('generation.failed', {
        workspaceId,
        sourceRevision: checkpoint.snapshot.revision,
        error: error instanceof Error ? error.message : String(error),
      });
      await this.options.repository
        .failGeneration({ lease, at: Math.max(this.now(), leaseAt) })
        .catch(() => undefined);
      throw error;
    }
  }

  repair(workspaceId: WorkspaceId): Promise<void> {
    return this.repairs.run(async () => {
      const ref = this.options.reference(workspaceId);
      const { source } = this.options;
      if (source.canRepair && !(await source.canRepair(ref))) return;
      this.controller.signal.throwIfAborted();
      debugWorkspacePreview('repair.open', { workspaceId });
      const opened = await source.open(ref, this.controller.signal);
      const document = opened.doc;
      try {
        // Nothing to render until the server's state arrives; the editor's
        // hydrated document schedules its own preview afterwards.
        if (document.isAwaitingAuthority() || !canReplicateForPreview(document))
          return;
        const checkpoint = workspacePreviewCheckpoint(document);
        debugWorkspacePreview('repair.checkpoint', {
          workspaceId,
          sourceRevision: checkpoint.snapshot.revision,
          firstPageId: checkpoint.firstPageId,
        });
        await this.generateSnapshot(checkpoint);
      } finally {
        await opened.close();
      }
    });
  }

  close(): Promise<void> {
    if (!this.closePromise) {
      this.controller.abort();
      this.closePromise = this.repairs.close(
        new Error('Workspace preview generator is closed.'),
      );
    }
    return this.closePromise;
  }

  private persistedResult(
    manifest: WorkspacePreviewManifest | null,
    checkpoint: WorkspacePreviewCheckpoint,
    at: number,
    bypassMinInterval: boolean,
  ): WorkspacePreviewGenerationResult | null {
    if (!manifest) return null;
    if (
      manifest.targetRevision !== checkpoint.snapshot.revision ||
      manifest.firstPageId !== checkpoint.firstPageId
    ) {
      return { status: 'superseded' };
    }
    if (
      manifest.status === 'generating' &&
      manifest.lease !== null &&
      manifest.lease.expiresAt > at
    ) {
      return { status: 'retry', retryAt: manifest.lease.expiresAt };
    }
    if (
      manifest.status === 'fresh' &&
      manifest.renderedRevision === checkpoint.snapshot.revision
    ) {
      return { status: 'up-to-date' };
    }
    // A renderer-version change can make a previously fresh image stale even
    // though its document revision has not changed. Repaint it on the first
    // dashboard visit instead of delaying the only visible repair request.
    const sameRevisionNeedsRepaint =
      manifest.status === 'stale' &&
      manifest.renderedRevision === checkpoint.snapshot.revision;
    if (
      !bypassMinInterval &&
      !sameRevisionNeedsRepaint &&
      manifest.generatedAt !== null &&
      manifest.generatedAt + WORKSPACE_PREVIEW_MIN_INTERVAL_MS > at
    ) {
      return {
        status: 'retry',
        retryAt: manifest.generatedAt + WORKSPACE_PREVIEW_MIN_INTERVAL_MS,
      };
    }
    return null;
  }
}

class RepairQueue {
  private readonly concurrency: number;
  private active = 0;
  private readonly queued: RepairJob[] = [];
  private closeReason: Error | null = null;
  private idleResolvers: (() => void)[] = [];

  constructor(concurrency: number) {
    this.concurrency = concurrency;
  }

  run<T>(job: () => Promise<T>): Promise<T> {
    if (this.closeReason) return Promise.reject(this.closeReason);
    return new Promise<T>((resolve, reject) => {
      this.queued.push({
        reject,
        execute: async () => {
          try {
            resolve(await job());
          } catch (error) {
            reject(error);
          }
        },
      });
      this.drain();
    });
  }

  close(reason: Error): Promise<void> {
    if (!this.closeReason) {
      this.closeReason = reason;
      for (const job of this.queued.splice(0)) job.reject(reason);
    }
    if (this.active === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  private drain(): void {
    while (this.active < this.concurrency) {
      const next = this.queued.shift();
      if (!next) return;
      this.active += 1;
      void next.execute().finally(() => {
        this.active -= 1;
        this.drain();
        if (this.active === 0 && this.queued.length === 0) {
          for (const resolve of this.idleResolvers.splice(0)) resolve();
        }
      });
    }
  }
}

interface RepairJob {
  execute(): Promise<void>;
  reject(error: unknown): void;
}
