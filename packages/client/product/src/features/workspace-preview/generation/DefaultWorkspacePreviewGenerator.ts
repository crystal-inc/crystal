import type { WorkspaceId, WorkspacePreviewRepository } from '@repo/workspace';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import {
  WORKSPACE_PREVIEW_FILL_RATIO,
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_LEASE_MS,
  WORKSPACE_PREVIEW_PRESET,
  WORKSPACE_PREVIEW_REPAIR_CONCURRENCY,
  WORKSPACE_PREVIEW_RENDERER_VERSION,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import type {
  WorkspacePreviewCheckpoint,
  WorkspacePreviewGenerator,
  WorkspacePreviewRenderer,
  WorkspacePreviewSource,
} from './types';

interface StaleObservation {
  checkpoint: WorkspacePreviewCheckpoint;
  sequence: number;
  marked: boolean;
  write: Promise<void>;
}

export interface DefaultWorkspacePreviewGeneratorOptions {
  repository: WorkspacePreviewRepository;
  renderer: WorkspacePreviewRenderer;
  source: WorkspacePreviewSource;
  now?: () => number;
  background?: string;
}

/**
 * Coordinates durable preview CAS work. Browser events and debounce policy
 * deliberately live in the scheduler; this class only consumes immutable
 * checkpoints and repository leases.
 */
export class DefaultWorkspacePreviewGenerator implements WorkspacePreviewGenerator {
  private readonly now: () => number;
  private readonly background: string;
  private readonly observations = new Map<string, StaleObservation>();
  private readonly repairs = new RepairQueue(WORKSPACE_PREVIEW_REPAIR_CONCURRENCY);

  constructor(private readonly options: DefaultWorkspacePreviewGeneratorOptions) {
    this.now = options.now ?? Date.now;
    this.background = options.background ?? DEFAULT_WORK_SURFACE_COLOR;
  }

  markSnapshotStale(checkpoint: WorkspacePreviewCheckpoint): Promise<void> {
    return this.ensureStale(checkpoint, true, this.now());
  }

  async generateSnapshot(
    checkpoint: WorkspacePreviewCheckpoint,
    at = this.now(),
  ): Promise<'committed' | 'superseded' | 'busy'> {
    await this.ensureStale(checkpoint, false, at);
    const lease = await this.options.repository.beginGeneration({
      workspaceId: checkpoint.snapshot.workspaceId as WorkspaceId,
      sourceRevision: checkpoint.snapshot.revision,
      firstPageId: checkpoint.firstPageId,
      at,
      leaseMs: WORKSPACE_PREVIEW_LEASE_MS,
    });
    if (!lease) return 'busy';

    try {
      const asset = await this.options.renderer.render({
        snapshot: checkpoint.snapshot,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        fillRatio: WORKSPACE_PREVIEW_FILL_RATIO,
        background: this.background,
      });
      const committed = await this.options.repository.commitGeneration({ lease, asset, at: this.now() });
      return committed ? 'committed' : 'superseded';
    } catch (error) {
      await this.options.repository.failGeneration({ lease, at: this.now() }).catch(() => undefined);
      throw error;
    }
  }

  repair(workspaceId: WorkspaceId, at?: number): Promise<void> {
    return this.repairs.run(async () => {
      const document = await this.options.source.open(workspaceId);
      try {
        const checkpoint: WorkspacePreviewCheckpoint = {
          snapshot: document.captureSnapshot(),
          firstPageId: document.getPages()[0]?.id ?? null,
        };
        await this.markSnapshotStale(checkpoint);
        await this.generateSnapshot(checkpoint, at ?? this.now());
      } finally {
        await document.destroy();
      }
    });
  }

  private ensureStale(
    checkpoint: WorkspacePreviewCheckpoint,
    observe: boolean,
    at: number,
  ): Promise<void> {
    const workspaceId = checkpoint.snapshot.workspaceId;
    const current = this.observations.get(workspaceId);
    if (current && sameCheckpoint(current.checkpoint, checkpoint)) {
      if (current.marked) return current.write;
      if (!observe) return this.enqueueStale(checkpoint, current.sequence + 1, at);
      return current.write;
    }
    if (current && !observe) {
      // A capture that was queued for an older snapshot must never move the
      // durable target backwards after a newer editor observation.
      return current.write;
    }
    return this.enqueueStale(checkpoint, (current?.sequence ?? 0) + 1, at);
  }

  private enqueueStale(
    checkpoint: WorkspacePreviewCheckpoint,
    sequence: number,
    at: number,
  ): Promise<void> {
    const workspaceId = checkpoint.snapshot.workspaceId;
    const previous = this.observations.get(workspaceId)?.write ?? Promise.resolve();
    const observation: StaleObservation = {
      checkpoint,
      sequence,
      marked: false,
      write: Promise.resolve(),
    };
    const write = previous.catch(() => undefined).then(async () => {
      // A stale write is intentionally serialized behind its predecessor; this
      // preserves observation order even when IndexedDB completion is delayed.
      await this.options.repository.markStale({
        workspaceId: checkpoint.snapshot.workspaceId as WorkspaceId,
        sourceRevision: checkpoint.snapshot.revision,
        firstPageId: checkpoint.firstPageId,
        rendererVersion: WORKSPACE_PREVIEW_RENDERER_VERSION,
        preset: WORKSPACE_PREVIEW_PRESET,
        width: WORKSPACE_PREVIEW_WIDTH,
        height: WORKSPACE_PREVIEW_HEIGHT,
        at,
      });
      if (this.observations.get(workspaceId) === observation) observation.marked = true;
    });
    observation.write = write;
    this.observations.set(workspaceId, observation);
    return write;
  }
}

function sameCheckpoint(a: WorkspacePreviewCheckpoint, b: WorkspacePreviewCheckpoint): boolean {
  return a.snapshot.revision === b.snapshot.revision && a.firstPageId === b.firstPageId;
}

class RepairQueue {
  private active = 0;
  private readonly queued: (() => Promise<void>)[] = [];

  constructor(private readonly concurrency: number) {}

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
