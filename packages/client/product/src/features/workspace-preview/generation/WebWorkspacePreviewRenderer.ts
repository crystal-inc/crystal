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
} from './PreviewHostLease';
import { createPreviewJobQueue, type PreviewJobQueue } from './PreviewJobQueue';
import {
  renderWorkspacePreviewJob,
  type RenderWorkspacePreviewJobDependencies,
} from './renderWorkspacePreviewJob';
import type {
  WorkspacePreviewRenderInput,
  WorkspacePreviewRenderer,
} from './types';
import { workspacePreviewViewport } from './workspacePreviewViewport';

export interface WebWorkspacePreviewRendererDependencies
  extends PreviewHostLeaseDependencies, RenderWorkspacePreviewJobDependencies {}

/** A small facade over renderer-lifetime queueing, host ownership, and one job. */
export class WebWorkspacePreviewRenderer implements WorkspacePreviewRenderer {
  private readonly hostLease: PreviewHostLease;
  private readonly queue: PreviewJobQueue;
  private readonly fixedSize: boolean;

  constructor(
    dependencies: WebWorkspacePreviewRendererDependencies = browserDependencies,
    /** A card is one fixed size; other bakes (page thumbnails) choose theirs. */
    fixedSize = true,
  ) {
    this.fixedSize = fixedSize;
    this.hostLease = createPreviewHostLease(dependencies);
    this.queue = createPreviewJobQueue((input, signal) =>
      renderWorkspacePreviewJob({
        input,
        dependencies,
        hostLease: this.hostLease,
        signal,
      }),
    );
  }

  render(input: WorkspacePreviewRenderInput) {
    if (
      this.fixedSize &&
      (input.width !== WORKSPACE_PREVIEW_WIDTH ||
        input.height !== WORKSPACE_PREVIEW_HEIGHT)
    ) {
      return Promise.reject(
        new Error(
          `Workspace previews require ${WORKSPACE_PREVIEW_WIDTH}×${WORKSPACE_PREVIEW_HEIGHT}.`,
        ),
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

/** The same offscreen bake for any page of a document, at any size. */
export function createBrowserPageThumbnailRenderer(): WorkspacePreviewRenderer {
  return new WebWorkspacePreviewRenderer(browserDependencies, false);
}

const browserDependencies: WebWorkspacePreviewRendererDependencies = {
  createCanvas: () => document.createElement('canvas'),
  loadRenderCore: loadEditorRenderCoreForPreview,
  createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
  createLocalScene: (graph) => new LocalScene(graph),
  createSerializer: (graph, localScene) =>
    new DeltaSerializerV2(graph, localScene),
  collectResources: collectPreviewResources,
  resolveViewport: workspacePreviewViewport,
};
