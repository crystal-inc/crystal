import type {
  WorkspaceId,
  WorkspacePreviewManifest,
  WorkspacePreviewRepository,
} from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import {
  WORKSPACE_PREVIEW_FILL_RATIO,
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_IDLE_MS,
  WORKSPACE_PREVIEW_LEASE_MS,
  WORKSPACE_PREVIEW_MAX_SCALE,
  WORKSPACE_PREVIEW_MIN_INTERVAL_MS,
  WORKSPACE_PREVIEW_PRESET,
  WORKSPACE_PREVIEW_REPAIR_CONCURRENCY,
  WORKSPACE_PREVIEW_RENDERER_VERSION,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerationResult,
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './types';
import { debugWorkspacePreview } from '../debug';

export interface DefaultWorkspacePreviewGeneratorOptions {
  repository: WorkspacePreviewRepository;
  renderer: WorkspacePreviewRenderer;
  source: WorkspacePreviewSource;
  now?: () => number;
  background?: string;
}

/** Coordinates durable preview CAS work, without owning browser event policy. */
export class DefaultWorkspacePreviewGenerator implements WorkspacePreviewGenerator {
  private readonly options: DefaultWorkspacePreviewGeneratorOptions;
  private readonly now: () => number;
  private readonly background: string;
  private readonly repairs = new RepairQueue(WORKSPACE_PREVIEW_REPAIR_CONCURRENCY);

  constructor(options: DefaultWorkspacePreviewGeneratorOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.background = options.background ?? DEFAULT_WORK_SURFACE_COLOR;
  }

  /**
   * Aim the durable manifest at `checkpoint` and render it when nothing
   * persisted says otherwise.
   *
   * Restating the target is part of generating, not a separate observation
   * step: `beginGeneration` only issues a lease for the manifest's current
   * target, so the two have to move together anyway. `markStale` is idempotent
   * and returns the manifest it settled on, which is exactly the state the
   * persisted-outcome checks need — so aiming and reading are one round trip.
   */
  async generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
  ): Promise<WorkspacePreviewGenerationResult> {
    const workspaceId = checkpoint.snapshot.workspaceId as WorkspaceId;
    const observedAt = this.now();
    const manifest = await this.options.repository.markStale({
      workspaceId,
      sourceRevision: checkpoint.snapshot.revision,
      firstPageId: checkpoint.firstPageId,
      rendererVersion: WORKSPACE_PREVIEW_RENDERER_VERSION,
      preset: WORKSPACE_PREVIEW_PRESET,
      width: WORKSPACE_PREVIEW_WIDTH,
      height: WORKSPACE_PREVIEW_HEIGHT,
      at: observedAt,
    });
    const persistedResult = this.persistedResult(manifest, checkpoint, observedAt);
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
      const current = await this.options.repository.getManifest(workspaceId, blockedAt);
      return this.persistedResult(current, checkpoint, blockedAt) ?? {
        status: 'retry',
        retryAt: blockedAt + WORKSPACE_PREVIEW_IDLE_MS,
      };
    }

    try {
      const asset = await this.options.renderer.render({
        snapshot: checkpoint.snapshot,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        fillRatio: WORKSPACE_PREVIEW_FILL_RATIO,
        maxScale: WORKSPACE_PREVIEW_MAX_SCALE,
        background: this.background,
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
      debugWorkspacePreview('repair.open', { workspaceId });
      const document = await this.options.source.open(workspaceId);
      try {
        const checkpoint: WorkspacePreviewCheckpoint = {
          snapshot: document.captureSnapshot(),
          firstPageId: document.getPages()[0]?.id ?? null,
        };
        debugWorkspacePreview('repair.checkpoint', {
          workspaceId,
          sourceRevision: checkpoint.snapshot.revision,
          firstPageId: checkpoint.firstPageId,
        });
        await this.generateSnapshot(checkpoint);
      } finally {
        await document.destroy();
      }
    });
  }

  private persistedResult(
    manifest: WorkspacePreviewManifest | null,
    checkpoint: WorkspacePreviewCheckpoint,
    at: number,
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
    if (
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
  private readonly queued: (() => Promise<void>)[] = [];

  constructor(concurrency: number) {
    this.concurrency = concurrency;
  }

  run<T>(job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queued.push(async () => {
        try {
          resolve(await job());
        } catch (error) {
          reject(error);
        }
      });
      this.drain();
    });
  }

  private drain(): void {
    while (this.active < this.concurrency) {
      const next = this.queued.shift();
      if (!next) return;
      this.active += 1;
      void next().finally(() => {
        this.active -= 1;
        this.drain();
      });
    }
  }
}
