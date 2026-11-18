import { createNode, type BaseNode, type SubPath } from '@repo/engine/nodes';
import type { Effect } from '@repo/paint';
import { hexToRgba } from '@repo/paint';
import {
  CRYSTAL_MARK_CONTOUR,
  CRYSTAL_MARK_VIEW_BOX,
} from '@/shared/components/crystalMarkContour';
import { EMBOSSED_MARK } from '@/shared/components/CrystalMark';
import type { Theme } from '@/shared/types/theme';

/** The one node id the empty-page mark is drawn under; it never exists in the document. */
export const EMPTY_CANVAS_MARK_ID = 'empty-canvas-mark';

/** The mark's width on screen, as the SVG box it is cut from: `clamp(160px, 31vw, 250px)`. */
const MIN_BOX_PX = 160;
const MAX_BOX_PX = 250;
const BOX_SHARE_OF_WIDTH = 0.31;

/** What the mark is placed from: the camera, and the canvas region it centres in (surface px). */
export interface EmptyCanvasMarkView {
  readonly viewport: {
    readonly x: number;
    readonly y: number;
    readonly scale: number;
  };
  /** The surface's width — the window's, since the canvas spans it. */
  readonly surfaceWidth: number;
  /** The visible canvas the mark centres in, relative to the surface. */
  readonly visible: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly theme: Theme;
}

const contourBounds = (() => {
  const xs = CRYSTAL_MARK_CONTOUR.flatMap((path) =>
    path.vertices.map((v) => v.x),
  );
  const ys = CRYSTAL_MARK_CONTOUR.flatMap((path) =>
    path.vertices.map((v) => v.y),
  );
  return { width: Math.max(...xs), height: Math.max(...ys) };
})();

/**
 * The empty page's mark as a scene node: the Crystal contour, embossed for the theme, standing at
 * a fixed SCREEN size in the middle of the visible canvas. It is drawn by the renderer as part of
 * the scene, so everything the renderer draws as chrome — a marquee, a selection, a creation
 * preview — lands above it, exactly as over the page itself. Placement is in world units: one
 * screen px is `1 / scale`, so the node is rebuilt whenever the camera moves.
 */
export function emptyCanvasMarkSize(surfaceWidth: number): number {
  return Math.min(
    MAX_BOX_PX,
    Math.max(MIN_BOX_PX, surfaceWidth * BOX_SHARE_OF_WIDTH),
  );
}

export function emptyCanvasMarkNode(
  view: EmptyCanvasMarkView,
  offsetY = 0,
): BaseNode {
  const { viewport, visible } = view;
  const boxPx = emptyCanvasMarkSize(view.surfaceWidth);
  const pxPerUnit = boxPx / CRYSTAL_MARK_VIEW_BOX.width;
  const worldPerUnit = pxPerUnit / viewport.scale;
  const worldPerPx = 1 / viewport.scale;
  const centerX = (visible.x + visible.width / 2 - viewport.x) / viewport.scale;
  const centerY =
    (visible.y + visible.height / 2 + offsetY - viewport.y) / viewport.scale;
  const boxCenter = {
    x: CRYSTAL_MARK_VIEW_BOX.x + CRYSTAL_MARK_VIEW_BOX.width / 2,
    y: CRYSTAL_MARK_VIEW_BOX.y + CRYSTAL_MARK_VIEW_BOX.height / 2,
  };
  const scaled = (point: { x: number; y: number } | null) =>
    point ? { x: point.x * worldPerUnit, y: point.y * worldPerUnit } : null;
  const subPaths: SubPath[] = CRYSTAL_MARK_CONTOUR.map((path) => ({
    closed: path.closed,
    vertices: path.vertices.map((vertex) => ({
      ...vertex,
      x: vertex.x * worldPerUnit,
      y: vertex.y * worldPerUnit,
      handleIn: scaled(vertex.handleIn),
      handleOut: scaled(vertex.handleOut),
    })),
  }));
  const mark = EMBOSSED_MARK[view.theme];
  const effects: Effect[] = mark.shadows.map((shadow, index) => ({
    referenceId: `emboss-${index}`,
    type: 'dropShadow',
    visible: true,
    color: shadow.color,
    offset: { x: shadow.x * worldPerPx, y: shadow.y * worldPerPx },
    radius: shadow.blur * worldPerPx,
    spread: 0,
  }));
  const box = {
    x: centerX - boxCenter.x * worldPerUnit,
    y: centerY - boxCenter.y * worldPerUnit,
    width: contourBounds.width * worldPerUnit,
    height: contourBounds.height * worldPerUnit,
  };
  const node = createNode('path', {
    transform: box,
    fills: {
      fills: [
        {
          referenceId: 'emboss-fill',
          paint: { type: 'solid', color: hexToRgba(mark.fill) },
          opacity: 1,
          visible: true,
        },
      ],
    },
    strokes: { strokes: [] },
    effects: { effects },
    path: { subPaths, fillRule: 'nonzero' },
  });
  // A document write rounds a path's box to whole units; this node is never written, and at a
  // deep zoom a whole world unit is many screen px, so it keeps its exact box.
  return {
    ...node,
    id: EMPTY_CANVAS_MARK_ID,
    name: 'Empty page mark',
    components: {
      ...node.components,
      transform: { ...node.components.transform, ...box },
    },
  };
}
