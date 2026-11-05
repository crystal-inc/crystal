import { prepareCandidateRenderGeometryReadWithMetrics } from '@repo/renderer/render-core/candidateRenderGeometry';
import { MAX_TEXT_MEASUREMENT_BYTES_PER_PASS } from '@repo/renderer/geometry-projection';
import { fitBoundsToViewport, type ViewportState } from '@repo/engine/geometry';
import {
  getPrimaryContent,
  LocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { PAGE_PREVIEW_HEIGHT, PAGE_PREVIEW_WIDTH } from '@repo/workspace';
import { collectPreviewResources } from '../../../workspace-preview/generation/collectPreviewResources';
import type { PreviewFontSource } from '../../../workspace-preview/generation/previewFontSource';
import type { RenderPreviewPageOptions } from '../../../workspace-preview/generation/renderWorkspacePreviewJob';
import type { WorkspacePreviewFraming } from '../../../workspace-preview/generation/workspacePreviewViewport';

/**
 * How a page preview is framed: the page-card preset's 720 × 450, its primary
 * content filling 92 % of the tile, magnified at most 2×.
 */
export const PAGE_PREVIEW_FRAMING: WorkspacePreviewFraming = {
  width: PAGE_PREVIEW_WIDTH,
  height: PAGE_PREVIEW_HEIGHT,
  fillRatio: 0.92,
  maxScale: 2,
};

/**
 * The camera a page preview is rendered through: fitted to the page's PRIMARY
 * content — its main cluster of work, not a far-off sketch or a stray marker —
 * and derived from the page alone, so the same page always gives the same
 * picture. An empty page parks the origin mid-tile.
 */
export function pagePreviewViewport(
  graph: SceneGraphLike,
  framing: WorkspacePreviewFraming,
): ViewportState {
  const content = getPrimaryContent(graph);
  if (content === null)
    return { x: framing.width / 2, y: framing.height / 2, scale: 1 };
  return fitBoundsToViewport(
    content.bounds,
    { width: framing.width, height: framing.height },
    { fillRatio: framing.fillRatio, maxScale: framing.maxScale, minScale: 0 },
  );
}

/**
 * Everything `renderPreviewPage` needs to bake a page preview, with its fonts
 * from `fonts`. A missing image is reported rather than fatal: the picture is
 * kept and marked incomplete.
 */
export function pagePreviewRenderDependencies(
  fonts: PreviewFontSource,
): RenderPreviewPageOptions['dependencies'] {
  return {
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
      collectPreviewResources(document, page, fonts, {
        missingImages: 'report',
      }),
    resolveViewport: pagePreviewViewport,
  };
}
