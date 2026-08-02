import { LocalScene } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import { cssToRgb24 } from '@repo/paint';
import { createRenderCoreExportChannel, type ExportChannel, type ExportStep } from '@repo/renderer';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { registerAsset } from '@repo/renderer/render-core/channels/assetRegistry';
import type { LoadedRenderCore } from '@/features/editor/core/render-core/loadRenderCore';
import { loadEditorRenderCoreForPreview } from '@/features/editor/core/render-core/previewRenderCoreAdapter';
import {
  WorkspaceDoc,
  type WorkspaceDocumentSnapshot,
  type WorkspacePage,
} from '@repo/workspace';
import {
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_HOST_IDLE_MS,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import { collectPreviewResources } from './collectPreviewResources';
import {
  workspacePreviewViewport,
  type WorkspacePreviewFraming,
} from './workspacePreviewViewport';
import type { PreviewResources, WorkspacePreviewRenderer } from './types';
import { debugWorkspacePreview } from '../debug';


type PreviewClone = Pick<WorkspaceDoc, 'getPages' | 'destroy'>;
type PreviewSerializer = Pick<
  DeltaSerializerV2,
  'dispose' | 'resolveAssetId' | 'resolveFontId' | 'serializeBulk'
>;
type PreviewHost = Pick<
  LoadedRenderCore,
  | 'applyDeltas'
  | 'isContextLost'
  | 'registerAsset'
  | 'registerFont'
  | 'rasterExport'
  | 'teardown'
>;

interface PreviewJob {
  input: Parameters<WorkspacePreviewRenderer['render']>[0];
  resolve: (asset: Awaited<ReturnType<WorkspacePreviewRenderer['render']>>) => void;
  reject: (error: unknown) => void;
}

export interface WebWorkspacePreviewRendererDependencies {
  createCanvas(): HTMLCanvasElement;
  loadRenderCore(canvas: HTMLCanvasElement): Promise<PreviewHost>;
  createEphemeralFromSnapshot(snapshot: WorkspaceDocumentSnapshot): Promise<PreviewClone>;
  createLocalScene(graph: WorkspacePage['sceneGraph']): LocalScene;
  createSerializer(graph: WorkspacePage['sceneGraph'], localScene: LocalScene): PreviewSerializer;
  collectResources(document: WorkspaceDoc, page: WorkspacePage): Promise<PreviewResources>;
  resolveViewport(
    graph: WorkspacePage['sceneGraph'],
    framing: WorkspacePreviewFraming,
  ): ViewportState;
}

/**
 * Browser-only preview renderer. It owns one detached WebGL canvas and drains
 * its queue strictly one job at a time, so individual workspace cards never
 * mount a canvas or allocate another WASM renderer.
 */
export class WebWorkspacePreviewRenderer implements WorkspacePreviewRenderer {
  private readonly dependencies: WebWorkspacePreviewRendererDependencies;
  private readonly jobs: PreviewJob[] = [];
  private draining: Promise<void> | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private host: PreviewHost | null = null;
  /**
   * One channel per HOST, not per job. render-core keeps a single export slot,
   * and the channel is what owns it on this side; a channel per job would leave
   * two of them believing they held it.
   */
  private channel: ExportChannel | null = null;
  /** The bake step this renderer has handed to a macrotask but not yet run. */
  private pendingStep: ExportStep | null = null;
  private stepTimeout: ReturnType<typeof setTimeout> | null = null;
  private idleTeardown: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(
    dependencies: WebWorkspacePreviewRendererDependencies = browserDependencies,
  ) {
    this.dependencies = dependencies;
  }

  render(input: Parameters<WorkspacePreviewRenderer['render']>[0]): Promise<Awaited<ReturnType<WorkspacePreviewRenderer['render']>>> {
    if (this.destroyed) return Promise.reject(new Error('Workspace preview renderer is destroyed.'));
    if (input.width !== WORKSPACE_PREVIEW_WIDTH || input.height !== WORKSPACE_PREVIEW_HEIGHT) {
      return Promise.reject(new Error(`Workspace previews require ${WORKSPACE_PREVIEW_WIDTH}×${WORKSPACE_PREVIEW_HEIGHT}.`));
    }
    return new Promise((resolve, reject) => {
      debugWorkspacePreview('renderer.queued', {
        workspaceId: input.snapshot.workspaceId,
        sourceRevision: input.snapshot.revision,
        queueDepth: this.jobs.length + 1,
      });
      this.jobs.push({ input, resolve, reject });
      this.drain();
    });
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    const error = new Error('Workspace preview renderer is destroyed.');
    this.jobs.splice(0).forEach((job) => job.reject(error));
    // ABANDON THE BAKE IN FLIGHT rather than stepping it out. `draining` only
    // settles once the running job's export does, and the steps that would
    // finish it are ~1 s-clamped macrotasks in a hidden tab — so without this
    // the teardown holds a second WebGL context and a WASM heap for however
    // long the rest of a bake nobody is waiting for takes.
    this.abandonPendingStep();
    await this.draining;
    this.releaseHost();
  }

  private drain(): void {
    if (this.draining) return;
    this.clearIdleTeardown();
    this.draining = this.drainJobs().finally(() => {
      this.draining = null;
      if (!this.destroyed && this.jobs.length > 0) this.drain();
      else this.scheduleIdleTeardown();
    });
  }

  /**
   * Give the context back once nothing is queued. Scrolling a collection keeps
   * reusing one host; visiting the dashboard once does not pin a WebGL context
   * and a WASM heap for the rest of the session.
   */
  private scheduleIdleTeardown(): void {
    if (this.destroyed || !this.host) return;
    this.clearIdleTeardown();
    this.idleTeardown = setTimeout(() => {
      this.idleTeardown = null;
      if (this.jobs.length === 0 && !this.draining) this.releaseHost();
    }, WORKSPACE_PREVIEW_HOST_IDLE_MS);
  }

  private clearIdleTeardown(): void {
    if (this.idleTeardown !== null) clearTimeout(this.idleTeardown);
    this.idleTeardown = null;
  }

  private releaseHost(): void {
    this.clearIdleTeardown();
    this.host?.teardown();
    this.host = null;
    this.canvas = null;
    this.channel = null;
  }

  /** Drop the queued step and the job behind it — O(1), see {@link ExportStep.abandon}. */
  private abandonPendingStep(): void {
    if (this.stepTimeout !== null) clearTimeout(this.stepTimeout);
    this.stepTimeout = null;
    const step = this.pendingStep;
    this.pendingStep = null;
    step?.abandon();
  }

  private async drainJobs(): Promise<void> {
    while (!this.destroyed && this.jobs.length > 0) {
      const job = this.jobs.shift()!;
      try {
        job.resolve(await this.renderJob(job.input));
      } catch (error) {
        job.reject(error);
      }
    }
  }

  private async ensureHost(): Promise<{ host: PreviewHost; channel: ExportChannel }> {
    if (this.host && this.canvas && this.channel) {
      return { host: this.host, channel: this.channel };
    }
    const canvas = this.dependencies.createCanvas();
    canvas.width = WORKSPACE_PREVIEW_WIDTH;
    canvas.height = WORKSPACE_PREVIEW_HEIGHT;
    const host = await this.dependencies.loadRenderCore(canvas);
    if (this.destroyed) {
      host.teardown();
      throw new Error('Workspace preview renderer is destroyed.');
    }
    // Built BEFORE the host is adopted: a host whose export ABI this renderer
    // cannot drive is no use to the next job either, so it is given straight
    // back rather than parked in `this.host` for every later job to retry.
    let channel: ExportChannel;
    try {
      channel = this.createExportChannel(host);
    } catch (error) {
      host.teardown();
      throw error;
    }
    this.canvas = canvas;
    this.host = host;
    this.channel = channel;
    return { host, channel };
  }

  private async renderJob(input: Parameters<WorkspacePreviewRenderer['render']>[0]): Promise<Awaited<ReturnType<WorkspacePreviewRenderer['render']>>> {
    let clone: PreviewClone | null = null;
    let serializer: PreviewSerializer | null = null;
    let hasPrimaryError = false;
    try {
      debugWorkspacePreview('renderer.start', {
        workspaceId: input.snapshot.workspaceId,
        sourceRevision: input.snapshot.revision,
      });
      clone = await this.dependencies.createEphemeralFromSnapshot(input.snapshot);
      const page = clone.getPages()[0];
      if (!page) throw new Error('Workspace preview clone has no first page.');
      const localScene = this.dependencies.createLocalScene(page.sceneGraph);
      serializer = this.dependencies.createSerializer(page.sceneGraph, localScene);
      const resources = await this.dependencies.collectResources(clone as WorkspaceDoc, page);
      const { host, channel } = await this.ensureHost();
      this.assertLiveContext(host);

      // Register clone bytes before bulk serialization. The shared asset
      // registry makes DeltaWireRegistry's first asset-id lookup fully offline.
      for (const image of resources.images) registerAsset(image.src, image.bytes);
      const delta = serializer.serializeBulk();
      this.pushResources(host, serializer, resources);
      if (await host.applyDeltas(delta) !== 0) throw new Error('Workspace preview bulk delta was rejected.');

      const viewport = this.dependencies.resolveViewport(page.sceneGraph, {
        width: input.width,
        height: input.height,
        fillRatio: input.fillRatio,
        maxScale: input.maxScale,
      });
      debugWorkspacePreview('renderer.channel', {
        workspaceId: input.snapshot.workspaceId,
        hasRegionExport: typeof host.rasterExport?._export_region === 'function',
      });
      const result = await channel.exportRegion({
        viewport,
        width: input.width,
        height: input.height,
        dpr: 1,
        background: cssToRgb24(input.background),
      });
      if (!result.ok) {
        const detail =
          'detail' in result.error ? result.error.detail : undefined;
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
      try {
        serializer?.dispose();
      } catch (cleanupError) {
        if (!hasPrimaryError) throw cleanupError;
      }
      try {
        await clone?.destroy();
      } catch (cleanupError) {
        if (!hasPrimaryError) throw cleanupError;
      }
    }
  }

  private pushResources(host: PreviewHost, serializer: PreviewSerializer, resources: PreviewResources): void {
    for (const image of resources.images) host.registerAsset(serializer.resolveAssetId(image.src), image.bytes);
    for (const font of resources.fonts) {
      host.registerFont(serializer.resolveFontId(font.family, font.weight, font.italic), font.bytes, {
        weight: font.weight,
        italic: font.italic,
      });
    }
  }

  /**
   * A region bake is a budgeted, resumable render-core job. This renderer owns
   * no frame loop — its host is a detached canvas nobody looks at — so it spends
   * the steps on macrotasks, leaving the dashboard free to paint between slices.
   * The pending step is TRACKED so a teardown can abandon it (see `destroy`);
   * dropping the handle would make the bake un-cancellable.
   *
   * A hidden tab still finishes the bake, which a `requestAnimationFrame` driver
   * would not — but browsers clamp background timers to ~1s, so a bake that
   * needs many steps finishes in minutes there, not milliseconds. That is the
   * right trade for a cache-filling background job: late beats never.
   *
   * `supersede`, not the channel's queued default: a preview is a regenerated
   * artifact of a document that keeps moving, so a bake of a revision a newer
   * request has already replaced is worthless. A user's or a plugin's export is
   * the opposite case, which is why the default is the other way round.
   */
  private createExportChannel(host: PreviewHost): ExportChannel {
    if (!host.rasterExport) throw new Error('Workspace preview region export is unavailable.');
    return createRenderCoreExportChannel(host.rasterExport, () => undefined, {
      concurrency: 'supersede',
      scheduleStep: (step) => {
        if (this.destroyed) {
          // A teardown that landed BETWEEN the export starting and its first step
          // being scheduled has nothing left to abandon, so `destroy` cannot cover
          // this one — the step arrives afterwards. Abandoning here is the same
          // O(1) cancel and keeps `draining` from waiting out a whole bake.
          // Mirrors `RenderCoreCanvasEngine.scheduleExportStep`.
          step.abandon();
          return;
        }
        this.pendingStep = step;
        this.stepTimeout = setTimeout(() => {
          this.stepTimeout = null;
          this.pendingStep = null;
          step.run();
        }, 0);
      },
    });
  }

  private assertLiveContext(host: PreviewHost): void {
    if (host.isContextLost()) throw new Error('Workspace preview WebGL context was lost.');
  }
}

const browserDependencies: WebWorkspacePreviewRendererDependencies = {
  createCanvas: () => document.createElement('canvas'),
  loadRenderCore: loadEditorRenderCoreForPreview,
  createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
  createLocalScene: (graph) => new LocalScene(graph),
  createSerializer: (graph, localScene) => new DeltaSerializerV2(graph, localScene),
  collectResources: collectPreviewResources,
  resolveViewport: workspacePreviewViewport,
};
