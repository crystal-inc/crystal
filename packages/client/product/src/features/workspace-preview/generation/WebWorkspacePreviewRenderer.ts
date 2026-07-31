import { LocalScene } from '@repo/engine/scene';
import { cssToRgb24 } from '@repo/paint';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { registerAsset } from '@repo/renderer/render-core/channels/assetRegistry';
import { createWorkspacePreviewPlan, type WorkspacePreviewPlan } from '@repo/renderer/render-core/preview/workspacePreviewPlan';
import type { LoadedRenderCore } from '@/shared/render-core/loadRenderCore';
import { loadRenderCore } from '@/shared/render-core/loadRenderCore';
import { encodeRgbaPng } from '@/shared/render-core/encodeRgbaPng';
import { bootstrapBundledFonts } from '@/shared/render-core/bootstrapBundledFonts';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';
import {
  WorkspaceDoc,
  type WorkspaceDocumentSnapshot,
  type WorkspacePage,
} from '@repo/workspace';
import {
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_WIDTH,
} from '../config';
import { collectPreviewResources } from './collectPreviewResources';
import type { PreviewResources, WorkspacePreviewRenderer } from './types';

const WORKSPACE_PREVIEW_RENDER_BUDGET_MS = 8;
const WORKSPACE_PREVIEW_MAX_RENDER_ATTEMPTS = 12;

type PreviewClone = Pick<WorkspaceDoc, 'getPages' | 'destroy'>;
type PreviewSerializer = Pick<
  DeltaSerializerV2,
  'dispose' | 'resolveAssetId' | 'resolveFontId' | 'serializeBulk'
>;
type PreviewHost = Pick<
  LoadedRenderCore,
  | 'applyDeltas'
  | 'cleanModifiers'
  | 'isContextLost'
  | 'readFrame'
  | 'registerAsset'
  | 'registerFont'
  | 'render'
  | 'setBackground'
  | 'setChrome'
  | 'setViewport'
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
  collectResources(document: WorkspaceDoc, page: WorkspacePage): PreviewResources;
  bootstrapBundledFonts(): Promise<void>;
  createPlan(input: {
    graph: WorkspacePage['sceneGraph'];
    width: number;
    height: number;
    fillRatio: number;
    maxScale: number;
    background: string;
  }): WorkspacePreviewPlan;
  encodePng(data: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array>;
  now(): number;
}

/**
 * Browser-only preview renderer. It owns one detached WebGL canvas and drains
 * its queue strictly one job at a time, so individual workspace cards never
 * mount a canvas or allocate another WASM renderer.
 */
export class WebWorkspacePreviewRenderer implements WorkspacePreviewRenderer {
  private readonly jobs: PreviewJob[] = [];
  private draining: Promise<void> | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private host: PreviewHost | null = null;
  private destroyed = false;

  constructor(private readonly dependencies: WebWorkspacePreviewRendererDependencies = browserDependencies) {}

  render(input: Parameters<WorkspacePreviewRenderer['render']>[0]): Promise<Awaited<ReturnType<WorkspacePreviewRenderer['render']>>> {
    if (this.destroyed) return Promise.reject(new Error('Workspace preview renderer is destroyed.'));
    if (input.width !== WORKSPACE_PREVIEW_WIDTH || input.height !== WORKSPACE_PREVIEW_HEIGHT) {
      return Promise.reject(new Error(`Workspace previews require ${WORKSPACE_PREVIEW_WIDTH}×${WORKSPACE_PREVIEW_HEIGHT}.`));
    }
    return new Promise((resolve, reject) => {
      this.jobs.push({ input, resolve, reject });
      this.drain();
    });
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    const error = new Error('Workspace preview renderer is destroyed.');
    this.jobs.splice(0).forEach((job) => job.reject(error));
    await this.draining;
    this.host?.teardown();
    this.host = null;
    this.canvas = null;
  }

  private drain(): void {
    if (this.draining) return;
    this.draining = this.drainJobs().finally(() => {
      this.draining = null;
      if (!this.destroyed && this.jobs.length > 0) this.drain();
    });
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

  private async ensureHost(): Promise<PreviewHost> {
    if (this.host && this.canvas) return this.host;
    const canvas = this.dependencies.createCanvas();
    canvas.width = WORKSPACE_PREVIEW_WIDTH;
    canvas.height = WORKSPACE_PREVIEW_HEIGHT;
    const host = await this.dependencies.loadRenderCore(canvas);
    if (this.destroyed) {
      host.teardown();
      throw new Error('Workspace preview renderer is destroyed.');
    }
    this.canvas = canvas;
    this.host = host;
    return host;
  }

  private async renderJob(input: Parameters<WorkspacePreviewRenderer['render']>[0]): Promise<Awaited<ReturnType<WorkspacePreviewRenderer['render']>>> {
    let clone: PreviewClone | null = null;
    let serializer: PreviewSerializer | null = null;
    let hasPrimaryError = false;
    try {
      clone = await this.dependencies.createEphemeralFromSnapshot(input.snapshot);
      const page = clone.getPages()[0];
      if (!page) throw new Error('Workspace preview clone has no first page.');
      await this.dependencies.bootstrapBundledFonts();
      const localScene = this.dependencies.createLocalScene(page.sceneGraph);
      serializer = this.dependencies.createSerializer(page.sceneGraph, localScene);
      const resources = this.dependencies.collectResources(clone as WorkspaceDoc, page);
      const host = await this.ensureHost();
      this.assertLiveContext(host);

      // Register clone bytes before bulk serialization. The shared asset
      // registry makes DeltaWireRegistry's first asset-id lookup fully offline.
      for (const image of resources.images) registerAsset(image.src, image.bytes);
      const delta = serializer.serializeBulk();
      this.pushResources(host, serializer, resources);
      if (await host.applyDeltas(delta) !== 0) throw new Error('Workspace preview bulk delta was rejected.');

      const plan = this.dependencies.createPlan({
        graph: page.sceneGraph,
        width: input.width,
        height: input.height,
        fillRatio: input.fillRatio,
        maxScale: 2,
        background: input.background,
      });
      const background = cssToRgb24(DEFAULT_WORK_SURFACE_COLOR);
      host.setBackground(background, background, 1);
      const scale = plan.viewport.scale;
      host.setViewport(scale > 0 ? plan.viewport.x / scale : 0, scale > 0 ? plan.viewport.y / scale : 0, scale, input.width, input.height, 1);
      host.setChrome(new Uint8Array());
      host.cleanModifiers();
      await this.renderToFull(host);

      const frame = await host.readFrame(input.width, input.height);
      if (
        !frame ||
        frame.width !== input.width ||
        frame.height !== input.height ||
        frame.data.byteLength !== input.width * input.height * 4
      ) {
        throw new Error('Workspace preview frame readback is unavailable.');
      }
      return { bytes: await this.dependencies.encodePng(frame.data, frame.width, frame.height), mimeType: 'image/png' };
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

  private renderToFull(host: PreviewHost): void {
    for (let attempt = 0; attempt < WORKSPACE_PREVIEW_MAX_RENDER_ATTEMPTS; attempt += 1) {
      this.assertLiveContext(host);
      const status = host.render(this.dependencies.now(), WORKSPACE_PREVIEW_RENDER_BUDGET_MS);
      if (status === 0) return;
      if (status < 0) throw new Error(`Workspace preview render failed with status ${status}.`);
    }
    throw new Error(`Workspace preview did not finish within ${WORKSPACE_PREVIEW_MAX_RENDER_ATTEMPTS} attempts.`);
  }

  private assertLiveContext(host: PreviewHost): void {
    if (host.isContextLost()) throw new Error('Workspace preview WebGL context was lost.');
  }
}

const browserDependencies: WebWorkspacePreviewRendererDependencies = {
  createCanvas: () => document.createElement('canvas'),
  loadRenderCore,
  createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
  createLocalScene: (graph) => new LocalScene(graph),
  createSerializer: (graph, localScene) => new DeltaSerializerV2(graph, localScene),
  collectResources: collectPreviewResources,
  bootstrapBundledFonts,
  createPlan: createWorkspacePreviewPlan,
  encodePng: encodeRgbaPng,
  now: () => performance.now(),
};
