import {
  createRenderCoreExportChannel,
  type ExportChannel,
  type ExportStep,
} from '@repo/renderer';
import {
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_HOST_IDLE_MS,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import type { PreviewHost } from './renderWorkspacePreviewJob';

export interface PreviewHostLease {
  acquire(): Promise<{ host: PreviewHost; channel: ExportChannel }>;
  releaseWhenIdle(): void;
  destroy(): void;
}

export interface PreviewHostLeaseDependencies {
  createCanvas(): HTMLCanvasElement;
  loadRenderCore(canvas: HTMLCanvasElement): Promise<PreviewHost>;
}

export function createPreviewHostLease(
  dependencies: PreviewHostLeaseDependencies,
): PreviewHostLease {
  let canvas: HTMLCanvasElement | null = null;
  let host: PreviewHost | null = null;
  let channel: ExportChannel | null = null;
  let loading: Promise<{ host: PreviewHost; channel: ExportChannel }> | null = null;
  let pendingStep: ExportStep | null = null;
  let stepTimeout: ReturnType<typeof setTimeout> | null = null;
  let idleTeardown: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  const clearIdleTeardown = (): void => {
    if (idleTeardown !== null) clearTimeout(idleTeardown);
    idleTeardown = null;
  };

  const abandonPendingStep = (): void => {
    if (stepTimeout !== null) clearTimeout(stepTimeout);
    stepTimeout = null;
    const step = pendingStep;
    pendingStep = null;
    step?.abandon();
  };

  const releaseHost = (): void => {
    clearIdleTeardown();
    host?.teardown();
    host = null;
    canvas = null;
    channel = null;
  };

  const createChannel = (nextHost: PreviewHost): ExportChannel => {
    if (!nextHost.rasterExport) {
      throw new Error('Workspace preview region export is unavailable.');
    }
    return createRenderCoreExportChannel(nextHost.rasterExport, () => undefined, {
      scheduleStep: (step) => {
        if (destroyed) {
          step.abandon();
          return;
        }
        pendingStep = step;
        stepTimeout = setTimeout(() => {
          stepTimeout = null;
          pendingStep = null;
          step.run();
        }, 0);
      },
    });
  };

  return {
    acquire() {
      if (destroyed) {
        return Promise.reject(new Error('Workspace preview renderer is destroyed.'));
      }
      clearIdleTeardown();
      if (host && canvas && channel) return Promise.resolve({ host, channel });
      if (loading) return loading;

      const nextCanvas = dependencies.createCanvas();
      nextCanvas.width = WORKSPACE_PREVIEW_WIDTH;
      nextCanvas.height = WORKSPACE_PREVIEW_HEIGHT;
      loading = dependencies.loadRenderCore(nextCanvas).then((nextHost) => {
        if (destroyed) {
          nextHost.teardown();
          throw new Error('Workspace preview renderer is destroyed.');
        }
        let nextChannel: ExportChannel;
        try {
          nextChannel = createChannel(nextHost);
        } catch (error) {
          nextHost.teardown();
          throw error;
        }
        canvas = nextCanvas;
        host = nextHost;
        channel = nextChannel;
        return { host: nextHost, channel: nextChannel };
      }).finally(() => {
        loading = null;
      });
      return loading;
    },
    releaseWhenIdle() {
      if (destroyed || !host) return;
      clearIdleTeardown();
      idleTeardown = setTimeout(() => {
        idleTeardown = null;
        releaseHost();
      }, WORKSPACE_PREVIEW_HOST_IDLE_MS);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      abandonPendingStep();
      releaseHost();
    },
  };
}
