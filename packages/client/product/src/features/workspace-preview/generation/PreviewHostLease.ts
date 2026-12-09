// The channel's own module, not the renderer's barrel: the page preview worker
// imports this lease and must not pull the editor's renderer in with it.
import {
  createRenderCoreExportChannel,
  type ExportChannel,
} from '@repo/renderer/render-core/readback/ExportChannel';
import {
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_HOST_IDLE_MS,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import type { PreviewCanvas } from '@/features/editor/core/render-core/previewRenderCoreHost';
import type { PreviewHost } from './renderWorkspacePreviewJob';

export interface PreviewHostLease {
  acquire(): Promise<{ host: PreviewHost; channel: ExportChannel }>;
  releaseWhenIdle(): void;
  destroy(): void;
}

export interface PreviewHostLeaseDependencies<
  Canvas extends PreviewCanvas = HTMLCanvasElement,
> {
  createCanvas(): Canvas;
  loadRenderCore(canvas: Canvas): Promise<PreviewHost>;
}

/** The size of the canvas a lease renders on; a file card's by default. */
export interface PreviewHostLeaseSize {
  readonly width: number;
  readonly height: number;
}

export function createPreviewHostLease<Canvas extends PreviewCanvas>(
  dependencies: PreviewHostLeaseDependencies<Canvas>,
  size: PreviewHostLeaseSize = {
    width: WORKSPACE_PREVIEW_WIDTH,
    height: WORKSPACE_PREVIEW_HEIGHT,
  },
): PreviewHostLease {
  let canvas: Canvas | null = null;
  let host: PreviewHost | null = null;
  let channel: ExportChannel | null = null;
  let loading: Promise<{ host: PreviewHost; channel: ExportChannel }> | null =
    null;
  let idleTeardown: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  const clearIdleTeardown = (): void => {
    if (idleTeardown !== null) clearTimeout(idleTeardown);
    idleTeardown = null;
  };

  const releaseHost = (): void => {
    clearIdleTeardown();
    channel?.dispose();
    host?.teardown();
    host = null;
    canvas = null;
    channel = null;
  };

  const createChannel = (nextHost: PreviewHost): ExportChannel => {
    if (!nextHost.rasterExport) {
      throw new Error('Workspace preview region export is unavailable.');
    }
    return createRenderCoreExportChannel(
      nextHost.rasterExport,
      () => undefined,
    );
  };

  return {
    acquire() {
      if (destroyed) {
        return Promise.reject(
          new Error('Workspace preview renderer is destroyed.'),
        );
      }
      clearIdleTeardown();
      if (host && canvas && channel) return Promise.resolve({ host, channel });
      if (loading) return loading;

      const nextCanvas = dependencies.createCanvas();
      nextCanvas.width = size.width;
      nextCanvas.height = size.height;
      loading = dependencies
        .loadRenderCore(nextCanvas)
        .then((nextHost) => {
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
        })
        .finally(() => {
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
      releaseHost();
    },
  };
}
