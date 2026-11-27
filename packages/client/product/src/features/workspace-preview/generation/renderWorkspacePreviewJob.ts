import type { ViewportState } from '@repo/engine/geometry';
import { LocalScene, type SceneGraphLike } from '@repo/engine/scene';
import { cssToRgb24 } from '@repo/paint';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import { sceneTextWorkingBytes } from '@repo/renderer/render-core/readback/export/textWorkingBytes';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { prepareCandidateRenderGeometryReadWithMetrics } from '@repo/renderer/render-core/candidateRenderGeometry';
import { capturePreparedScene } from '@repo/renderer/render-core/capture';
import type { RenderCoreHost, RenderCoreExportExports } from '@repo/renderer';
import {
  DeltaSerializerV2,
  type InstanceOverrideResolutionContext,
} from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  WorkspaceDoc,
  type WorkspaceDocumentSnapshot,
  type WorkspaceDocOptions,
  type WorkspacePage,
} from '@repo/workspace';
import { debugWorkspacePreview } from '../debug';
import type { PreviewHostLease } from './PreviewHostLease';
import type {
  PreviewRenderResult,
  PreviewResources,
  PreviewRenderInput,
} from './types';
import type { WorkspacePreviewFraming } from './workspacePreviewViewport';

export type PreviewClone = Pick<
  WorkspaceDoc,
  'getPages' | 'getUserPages' | 'destroy' | 'componentIndex'
>;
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
  textLayoutMetrics: NonNullable<RenderCoreHost['textLayoutMetrics']>;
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
    resolution: InstanceOverrideResolutionContext,
    getTextLayoutMetrics: () => TextLayoutMetricsProvider | null,
  ): PreviewSerializer;
  prepareGeometry: typeof prepareCandidateRenderGeometryReadWithMetrics;
  collectResources(
    document: WorkspaceDoc,
    page: WorkspacePage,
  ): Promise<PreviewResources>;
  resolveViewport(
    graph: SceneGraphLike,
    framing: WorkspacePreviewFraming,
  ): ViewportState;
}

export interface RenderWorkspacePreviewJobOptions {
  input: PreviewRenderInput;
  dependencies: RenderWorkspacePreviewJobDependencies;
  hostLease: PreviewHostLease;
  signal: AbortSignal;
}

export async function renderWorkspacePreviewJob({
  input,
  dependencies,
  hostLease,
  signal,
}: RenderWorkspacePreviewJobOptions): Promise<
  PreviewRenderResult<'image/jpeg' | 'image/png'>
> {
  let clone: PreviewClone | null = null;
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
    const pages = clone.getUserPages();
    const page = input.pageId
      ? pages.find((value) => value.id === input.pageId)
      : pages[0];
    if (!page) throw new Error('Workspace preview clone has no such page.');
    const result = await renderPreviewPage({
      document: clone as WorkspaceDoc,
      page,
      framing: input,
      background: input.background,
      format: input.format,
      dependencies,
      hostLease,
      signal,
    });
    debugWorkspacePreview('renderer.export', {
      workspaceId: input.snapshot.workspaceId,
      sourceRevision: input.snapshot.revision,
      byteLength: result.bytes.byteLength,
    });
    return result;
  } catch (error) {
    hasPrimaryError = true;
    throw error;
  } finally {
    try {
      await clone?.destroy();
    } catch (cleanupError) {
      // `hasPrimaryError` is exactly the guard the rule asks for: a cleanup
      // failure is only raised when there is no in-flight exception for it to
      // swallow.
      // eslint-disable-next-line no-unsafe-finally
      if (!hasPrimaryError) throw cleanupError;
    }
  }
}

export interface RenderPreviewPageOptions {
  /** The open document the page belongs to: a clone, or a worker's replica. */
  document: WorkspaceDoc;
  page: WorkspacePage;
  framing: WorkspacePreviewFraming;
  background: string;
  format?: PreviewRenderInput['format'];
  dependencies: Pick<
    RenderWorkspacePreviewJobDependencies,
    | 'createLocalScene'
    | 'createSerializer'
    | 'prepareGeometry'
    | 'collectResources'
    | 'resolveViewport'
  >;
  hostLease: PreviewHostLease;
  signal: AbortSignal;
}

/**
 * Render one page of an open document through a leased host: serialize it,
 * push its resources, frame it and export the region. The document
 * is the caller's and outlives the call.
 */
export function renderPreviewPage(
  options: RenderPreviewPageOptions & { format?: 'jpg' },
): Promise<PreviewRenderResult>;
export function renderPreviewPage(
  options: RenderPreviewPageOptions,
): Promise<PreviewRenderResult<'image/jpeg' | 'image/png'>>;
export async function renderPreviewPage({
  document,
  page,
  framing,
  background,
  format,
  dependencies,
  hostLease,
  signal,
}: RenderPreviewPageOptions): Promise<
  PreviewRenderResult<'image/jpeg' | 'image/png'>
> {
  let serializer: PreviewSerializer | null = null;
  let hasPrimaryError = false;
  try {
    throwIfAborted(signal);
    const localScene = dependencies.createLocalScene(page.sceneGraph);
    const resolution = { pageId: page.id, components: document.componentIndex };
    let textLayoutMetrics: TextLayoutMetricsProvider | null = null;
    serializer = dependencies.createSerializer(
      page.sceneGraph,
      localScene,
      resolution,
      () => textLayoutMetrics,
    );
    const resources = await awaitAbortable(
      dependencies.collectResources(document, page),
      signal,
    );
    const { host, channel } = await awaitAbortable(hostLease.acquire(), signal);
    if (host.isContextLost()) {
      throw new Error('Workspace preview WebGL context was lost.');
    }

    if (typeof host.textLayoutMetrics !== 'function')
      throw new Error('Workspace preview text metrics are unavailable.');

    pushResources(host, serializer, resources);
    textLayoutMetrics = createTextLayoutMetricsChannel(
      host.textLayoutMetrics,
      (family, weight, italic) =>
        serializer!.resolveFontId(family, weight, italic),
    );
    const prepared = dependencies.prepareGeometry(
      page.sceneGraph,
      localScene,
      textLayoutMetrics,
      resolution,
    );
    if (!prepared.ok)
      throw new Error(
        `Workspace preview geometry is unavailable: ${prepared.failure.kind}.`,
      );
    const delta = serializer.serializeBulk();
    const applyResult = await awaitAbortable(
      Promise.resolve(host.applyDeltas(delta)),
      signal,
    );
    if (applyResult !== 0) {
      throw new Error('Workspace preview bulk delta was rejected.');
    }

    const viewport = dependencies.resolveViewport(prepared.graph, {
      width: framing.width,
      height: framing.height,
      fillRatio: framing.fillRatio,
      maxScale: framing.maxScale,
    });
    debugWorkspacePreview('renderer.channel', {
      hasRegionExport: typeof host.rasterExport?._export_region === 'function',
    });
    const result = await capturePreparedScene({
      kind: 'region',
      channel,
      options: {
        viewport,
        width: framing.width,
        height: framing.height,
        dpr: 1,
        background: format === 'png' ? 0 : cssToRgb24(background),
        format,
        // A region lays out every text of the page, past the default's ~500 paragraphs.
        textWorkingBytes: sceneTextWorkingBytes(page.sceneGraph),
      },
      signal,
    });
    // An image the renderer could not prepare within its budget is drawn as a
    // placeholder and reported, exactly as an unreadable one is.
    const drawnShort = result.diagnostics.length > 0;
    return {
      bytes: result.bytes,
      mimeType: result.mimeType,
      ...(resources.missingImages || drawnShort
        ? {
            incomplete:
              (resources.missingImages?.length ?? 0) > 0 || drawnShort,
          }
        : {}),
    };
  } catch (error) {
    hasPrimaryError = true;
    throw error;
  } finally {
    hostLease.releaseWhenIdle();
    try {
      serializer?.dispose();
    } catch (cleanupError) {
      // eslint-disable-next-line no-unsafe-finally
      if (!hasPrimaryError) throw cleanupError;
    }
  }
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
