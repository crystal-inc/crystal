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

interface StaleObservation {
  checkpoint: WorkspacePreviewCheckpoint;
  sequence: number;
  marked: boolean;
  failed: boolean;
  write: Promise<void>;
}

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
  private readonly observations = new Map<string, StaleObservation>();
  private readonly repairs = new RepairQueue(WORKSPACE_PREVIEW_REPAIR_CONCURRENCY);

  constructor(options: DefaultWorkspacePreviewGeneratorOptions) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.background = options.background ?? DEFAULT_WORK_SURFACE_COLOR;
  }

  markSnapshotStale(checkpoint: WorkspacePreviewCheckpoint): Promise<void> {
    return this.ensureStale(checkpoint, true);
  }

  async generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
  ): Promise<WorkspacePreviewGenerationResult> {
    await this.ensureStale(checkpoint, false);
    const workspaceId = checkpoint.snapshot.workspaceId as WorkspaceId;
    const observedAt = this.now();
    const manifest = await this.options.repository.getManifest(workspaceId, observedAt);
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
        await this.markSnapshotStale(checkpoint);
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

  private ensureStale(
    checkpoint: WorkspacePreviewCheckpoint,
    observe: boolean,
  ): Promise<void> {
    const workspaceId = checkpoint.snapshot.workspaceId;
    const current = this.observations.get(workspaceId);
    if (current && sameCheckpoint(current.checkpoint, checkpoint)) {
      if (current.marked) return current.write;
      if (current.failed) return this.enqueueStale(checkpoint, current.sequence + 1);
      return current.write;
    }
    if (current && !observe) {
      // An older scheduled capture must not move a newer editor observation
      // backwards. The persisted CAS check will report it as superseded.
      return current.write;
    }
    return this.enqueueStale(checkpoint, (current?.sequence ?? 0) + 1);
  }

  private enqueueStale(
    checkpoint: WorkspacePreviewCheckpoint,
    sequence: number,
  ): Promise<void> {
    const workspaceId = checkpoint.snapshot.workspaceId;
    const previous = this.observations.get(workspaceId)?.write ?? Promise.resolve();
    const observation: StaleObservation = {
      checkpoint,
      sequence,
      marked: false,
      failed: false,
      write: Promise.resolve(),
    };
    const write = previous.catch(() => undefined).then(async () => {
      await this.options.repository.markStale({
        workspaceId: checkpoint.snapshot.workspaceId as WorkspaceId,
        sourceRevision: checkpoint.snapshot.revision,
        firstPageId: checkpoint.firstPageId,
        rendererVersion: WORKSPACE_PREVIEW_RENDERER_VERSION,
        preset: WORKSPACE_PREVIEW_PRESET,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        at: this.now(),
      });
    });
    observation.write = write;
    this.observations.set(workspaceId, observation);
    void write.then(
      () => {
        if (this.observations.get(workspaceId) === observation) observation.marked = true;
      },
      () => {
        if (this.observations.get(workspaceId) === observation) observation.failed = true;
      },
    );
    return write;
  }
}

function sameCheckpoint(a: WorkspacePreviewCheckpoint, b: WorkspacePreviewCheckpoint): boolean {
  return a.snapshot.revision === b.snapshot.revision && a.firstPageId === b.firstPageId;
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
