import {
  boundsFromPoints,
  getIntersectionArea,
  getNodeRotatedVisualBounds,
  getNodeWorldCorners,
  MIN_ZOOM,
  screenToWorld,
  type Bounds,
  type ViewportState,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PageFraming } from '@/features/editor/core/operations/viewport/frameOpeningView';
import { pageSourceProject } from './sourceLocations';
import { sourceScreenNodeId } from './sourceScreenNodeId';

function sourceScreenViewport(bounds: Bounds, visible: Bounds): ViewportState {
  // Read a web screen from its top. A long scrolling page still has the same readable width.
  const scale = Math.max(
    MIN_ZOOM,
    Math.min(1, (visible.width * 0.9) / bounds.width),
  );
  return {
    scale,
    x:
      visible.x + (visible.width - bounds.width * scale) / 2 - bounds.x * scale,
    y: visible.y + Math.min(32, visible.height * 0.05) - bounds.y * scale,
  };
}

const isShown = (graph: SceneGraphLike, id: string): boolean => {
  const appearance = graph.getNode(id)?.components.appearance;
  return !!appearance?.visible && appearance.opacity > 0;
};

/**
 * The camera an imported screen wants: read from its top, at a readable width.
 * One the page was left at stands while it shows anything of the page. Null for
 * any other page, and once its screen is gone.
 */
export function sourcePageFraming(
  doc: WorkspaceDoc,
  pageId: string,
): PageFraming {
  return (graph, visible, kept) => {
    if (!pageSourceProject(doc, pageId)) return null;
    const roots = graph.getRootIds();
    const screen = sourceScreenNodeId(pageId, 0);
    if (
      !roots.includes(screen) ||
      graph.getNode(screen)?.type !== 'frame' ||
      !isShown(graph, screen)
    )
      return null;
    const corners = getNodeWorldCorners(graph, screen);
    if (!corners) return null;
    const bounds = boundsFromPoints(corners);
    if (!(bounds.width > 0 && bounds.height > 0)) return null;
    if (kept) {
      const seen = {
        ...screenToWorld(visible.x, visible.y, kept),
        width: visible.width / kept.scale,
        height: visible.height / kept.scale,
      };
      const showsPage = roots.some(
        (id) =>
          isShown(graph, id) &&
          getIntersectionArea(
            id === screen ? bounds : getNodeRotatedVisualBounds(graph, id),
            seen,
          ) > 0,
      );
      if (showsPage) return null;
    }
    return sourceScreenViewport(bounds, visible);
  };
}
