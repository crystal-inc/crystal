import { prepareCandidateRenderGeometryReadWithMetrics } from '@repo/renderer/render-core/candidateRenderGeometry';
import { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '@repo/renderer/geometry-projection';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { WorkspaceDoc } from '@repo/workspace';
import { loadEditorRenderCoreForPreview } from '@/features/editor/core/render-core/previewRenderCoreAdapter';
import { WORKSPACE_PREVIEW_HEIGHT, WORKSPACE_PREVIEW_WIDTH } from '../config';
import { collectPreviewResources } from './collectPreviewResources';
import {
  createPreviewHostLease,
  type PreviewHostLease,
  type PreviewHostLeaseDependencies,
  type PreviewHostLeaseSize,
} from './PreviewHostLease';
import { createPreviewJobQueue, type PreviewJobQueue } from './PreviewJobQueue';
import {
  renderWorkspacePreviewJob,
  type RenderWorkspacePreviewJobDependencies,
} from './renderWorkspacePreviewJob';
import { editorPreviewFontSource } from './previewFontSource';
import type {
  PreviewRenderInput,
  PreviewRenderResult,
  WorkspacePreviewRenderer,
} from './types';
import { workspacePreviewViewport } from './workspacePreviewViewport';

export interface WebWorkspacePreviewRendererDependencies
  extends PreviewHostLeaseDependencies, RenderWorkspacePreviewJobDependencies {}

/** A small facade over renderer-lifetime queueing, host ownership, and one job. */
export class WebWorkspacePreviewRenderer implements WorkspacePreviewRenderer {
  private readonly hostLease: PreviewHostLease;
  private readonly queue: PreviewJobQueue<
    PreviewRenderResult<'image/jpeg' | 'image/png'>
  >;
  private readonly size: PreviewHostLeaseSize;

  constructor(
    dependencies: WebWorkspacePreviewRendererDependencies = browserDependencies,
    /** The one size this renderer bakes: a file card's unless told otherwise. */
    size: PreviewHostLeaseSize = {
      width: WORKSPACE_PREVIEW_WIDTH,
      height: WORKSPACE_PREVIEW_HEIGHT,
    },
  ) {
    this.size = size;
    this.hostLease = createPreviewHostLease(dependencies, size);
    this.queue = createPreviewJobQueue((input, signal) =>
      renderWorkspacePreviewJob({
        input,
        dependencies,
        hostLease: this.hostLease,
        signal,
      }),
    );
  }

  render(
    input: PreviewRenderInput & { format?: 'jpg' },
  ): Promise<PreviewRenderResult>;
  render(
    input: PreviewRenderInput & { format: 'png' },
  ): Promise<PreviewRenderResult<'image/png'>>;
  render(
    input: PreviewRenderInput,
  ): Promise<PreviewRenderResult<'image/jpeg' | 'image/png'>>;
  render(
    input: PreviewRenderInput,
  ): Promise<PreviewRenderResult<'image/jpeg' | 'image/png'>> {
    const { width, height } = this.size;
    if (input.width !== width || input.height !== height) {
      return Promise.reject(
        new Error(`This preview renderer requires ${width}×${height}.`),
      );
    }
    return this.queue.enqueue(input);
  }

  async destroy(): Promise<void> {
    const draining = this.queue.destroy(
      new Error('Workspace preview renderer is destroyed.'),
    );
    this.hostLease.destroy();
    await draining;
  }
}

export function createBrowserWorkspacePreviewRenderer(
  createCanvas: () => HTMLCanvasElement = browserDependencies.createCanvas,
): WorkspacePreviewRenderer {
  return new WebWorkspacePreviewRenderer(
    createCanvas === browserDependencies.createCanvas
      ? browserDependencies
      : { ...browserDependencies, createCanvas },
  );
}

const browserDependencies: WebWorkspacePreviewRendererDependencies = {
  createCanvas: () => document.createElement('canvas'),
  loadRenderCore: loadEditorRenderCoreForPreview,
  createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
  createLocalScene: (graph) => new LocalScene(graph),
  createSerializer: (graph, localScene, resolution, metrics) =>
    new DeltaSerializerV2(
      graph,
      localScene,
      resolution,
      undefined,
      undefined,
      metrics,
      MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
    ),
  prepareGeometry: prepareCandidateRenderGeometryReadWithMetrics,
  collectResources: (document, page) =>
    collectPreviewResources(document, page, editorPreviewFontSource),
  resolveViewport: workspacePreviewViewport,
};
