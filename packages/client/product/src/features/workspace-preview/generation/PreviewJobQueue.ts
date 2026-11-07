import { debugWorkspacePreview } from '../debug';
import type { PreviewRenderInput } from './types';

export interface PreviewJobQueue<Result> {
  enqueue(input: PreviewRenderInput): Promise<Result>;
  destroy(reason: Error): Promise<void>;
}

interface QueuedJob<Result> {
  input: PreviewRenderInput;
  resolve(asset: Result): void;
  reject(error: unknown): void;
}

export function createPreviewJobQueue<Result>(
  run: (input: PreviewRenderInput, signal: AbortSignal) => Promise<Result>,
): PreviewJobQueue<Result> {
  const controller = new AbortController();
  const queued: QueuedJob<Result>[] = [];
  let draining: Promise<void> | null = null;
  let destroyed: Error | null = null;

  const drain = (): void => {
    if (draining || destroyed) return;
    draining = drainJobs().finally(() => {
      draining = null;
      if (!destroyed && queued.length > 0) drain();
    });
  };

  const drainJobs = async (): Promise<void> => {
    while (!destroyed && queued.length > 0) {
      const job = queued.shift()!;
      try {
        job.resolve(await run(job.input, controller.signal));
      } catch (error) {
        job.reject(error);
      }
    }
  };

  return {
    enqueue(input) {
      if (destroyed) return Promise.reject(destroyed);
      return new Promise((resolve, reject) => {
        debugWorkspacePreview('renderer.queued', {
          workspaceId: input.snapshot.workspaceId,
          sourceRevision: input.snapshot.revision,
          queueDepth: queued.length + 1,
        });
        queued.push({ input, resolve, reject });
        drain();
      });
    },
    async destroy(reason) {
      if (destroyed) return draining ?? Promise.resolve();
      destroyed = reason;
      controller.abort(reason);
      for (const job of queued.splice(0)) job.reject(reason);
      await draining;
    },
  };
}
