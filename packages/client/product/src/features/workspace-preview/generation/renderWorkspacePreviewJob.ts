import type { ViewportState } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { cssToRgb24 } from '@repo/paint';
import type {
  ExportChannel,
  RenderCoreHost,
  RenderCoreExportExports,
} from '@repo/renderer';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  WorkspaceDoc,
  type WorkspaceDocumentSnapshot,
  type WorkspaceDocOptions,
  type WorkspacePage,
  type WorkspacePreviewAsset,
} from '@repo/workspace';
import { debugWorkspacePreview } from '../debug';
import type { PreviewHostLease } from './PreviewHostLease';
import type { PreviewResources, WorkspacePreviewRenderInput } from './types';
import type { WorkspacePreviewFraming } from './workspacePreviewViewport';

export type PreviewClone = Pick<WorkspaceDoc, 'getPages' | 'destroy'>;
export type PreviewSerializer = Pick<
  DeltaSerializerV2,
  | 'dispose'
  | 'resolveAssetId'
  | 'resolveFontFaceId'
  | 'resolveFontId'
  | 'serializeBulk'
>;
/** The narrow WASM surface an offscreen workspace-preview bake actually owns. */
export interface PreviewHost {
  applyDeltas: RenderCoreHost['applyDeltas'];
  isContextLost: RenderCoreHost['isContextLost'];
  registerAsset: RenderCoreHost['registerAsset'];
  registerFont: RenderCoreHost['registerFont'];
  rasterExport: RenderCoreExportExports;
  teardown: RenderCoreHost['teardown'];
}

export interface RenderWorkspacePreviewJobDependencies {
  createEphemeralFromSnapshot(
    snapshot: WorkspaceDocumentSnapshot,
    options?: Pick<WorkspaceDocOptions, 'imageStore'>,
  ): Promise<PreviewClone>;
  createLocalScene(graph: WorkspacePage['sceneGraph']): LocalScene;
  createSerializer(
    graph: WorkspacePage['sceneGraph'],
    localScene: LocalScene,
  ): PreviewSerializer;
  collectResources(
    document: WorkspaceDoc,
    page: WorkspacePage,
  ): Promise<PreviewResources>;
  resolveViewport(
    graph: WorkspacePage['sceneGraph'],
    framing: WorkspacePreviewFraming,
  ): ViewportState;
}

export interface RenderWorkspacePreviewJobOptions {
  input: WorkspacePreviewRenderInput;
  dependencies: RenderWorkspacePreviewJobDependencies;
  hostLease: PreviewHostLease;
  signal: AbortSignal;
}

export async function renderWorkspacePreviewJob({
  input,
  dependencies,
  hostLease,
  signal,
}: RenderWorkspacePreviewJobOptions): Promise<WorkspacePreviewAsset> {
  let clone: PreviewClone | null = null;
  let serializer: PreviewSerializer | null = null;
  let hasPrimaryError = false;
  try {
    debugWorkspacePreview('renderer.start', {
      workspaceId: input.snapshot.workspaceId,
      sourceRevision: input.snapshot.revision,
    });
    clone = await acquireOwned(
      input.imageReader
        ? dependencies.createEphemeralFromSnapshot(input.snapshot, {
            imageStore: {
              peek: () => null,
              load: input.imageReader,
              put: () => {
                throw new Error('Workspace preview resources are read-only.');
              },
            },
          })
        : dependencies.createEphemeralFromSnapshot(input.snapshot),
      signal,
      async (lateClone) => lateClone.destroy(),
    );
    const pages = clone.getPages();
    const page = input.pageId
      ? pages.find((value) => value.id === input.pageId)
      : pages[0];
    if (!page) throw new Error('Workspace preview clone has no such page.');
    throwIfAborted(signal);
    const localScene = dependencies.createLocalScene(page.sceneGraph);
    serializer = dependencies.createSerializer(page.sceneGraph, localScene);
    const resources = await awaitAbortable(
      dependencies.collectResources(clone as WorkspaceDoc, page),
      signal,
    );
    const { host, channel } = await awaitAbortable(hostLease.acquire(), signal);
    if (host.isContextLost()) {
      throw new Error('Workspace preview WebGL context was lost.');
    }

    const delta = serializer.serializeBulk();
    pushResources(host, serializer, resources);
    const applyResult = await awaitAbortable(
      Promise.resolve(host.applyDeltas(delta)),
      signal,
    );
    if (applyResult !== 0) {
      throw new Error('Workspace preview bulk delta was rejected.');
    }

    const viewport = dependencies.resolveViewport(page.sceneGraph, {
      width: input.width,
      height: input.height,
      fillRatio: input.fillRatio,
      maxScale: input.maxScale,
    });
    debugWorkspacePreview('renderer.channel', {
      workspaceId: input.snapshot.workspaceId,
      hasRegionExport: typeof host.rasterExport?._export_region === 'function',
    });
    const result = await awaitAbortable(
      exportRegion(channel, input, viewport, signal),
      signal,
    );
    if (!result.ok) {
      const detail = 'detail' in result.error ? result.error.detail : undefined;
      throw new Error(
        `Workspace preview region export failed: ${result.error.kind}${detail ? ` (${detail})` : ''}.`,
      );
    }
    debugWorkspacePreview('renderer.export', {
      workspaceId: input.snapshot.workspaceId,
      sourceRevision: input.snapshot.revision,
      byteLength: result.bytes.byteLength,
    });
    return { bytes: result.bytes, mimeType: 'image/jpeg' };
  } catch (error) {
    hasPrimaryError = true;
    throw error;
  } finally {
    const cleanupErrors: unknown[] = [];
    hostLease.releaseWhenIdle();
    try {
      serializer?.dispose();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    try {
      await clone?.destroy();
    } catch (cleanupError) {
      cleanupErrors.push(cleanupError);
    }
    if (!hasPrimaryError && cleanupErrors.length > 0) {
      // `hasPrimaryError` is exactly the guard the rule asks for: a cleanup failure
      // is only raised when there is no in-flight exception for it to swallow.
      // eslint-disable-next-line no-unsafe-finally
      throw cleanupErrors[0];
    }
  }
}

function exportRegion(
  channel: ExportChannel,
  input: WorkspacePreviewRenderInput,
  viewport: ViewportState,
  signal: AbortSignal,
) {
  return channel.exportRegion({
    viewport,
    width: input.width,
    height: input.height,
    dpr: 1,
    background: cssToRgb24(input.background),
    signal,
  });
}

function pushResources(
  host: PreviewHost,
  serializer: PreviewSerializer,
  resources: PreviewResources,
): void {
  for (const image of resources.images) {
    host.registerAsset(serializer.resolveAssetId(image.src), image.bytes);
  }
  for (const font of resources.fonts) {
    const familyId = serializer.resolveFontId(
      font.family,
      font.weight,
      font.italic,
    );
    const faceId = serializer.resolveFontFaceId(
      font.family,
      font.weight,
      font.italic,
      font.subsetTag,
    );
    host.registerFont(familyId, faceId, font.bytes, {
      weight: font.weight,
      italic: font.italic,
      ...(font.isFallback ? { isFallback: true } : {}),
    });
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason;
}

function awaitAbortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return acquireOwned(work, signal, () => undefined);
}

function acquireOwned<T>(
  work: Promise<T>,
  signal: AbortSignal,
  disposeLate: (value: T) => void | Promise<void>,
): Promise<T> {
  if (signal.aborted) {
    void work.then(disposeLate, () => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    let aborted = false;
    const onAbort = () => {
      aborted = true;
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (aborted) {
          void Promise.resolve(disposeLate(value)).catch(() => undefined);
          return;
        }
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        if (!aborted) reject(error);
      },
    );
  });
}
