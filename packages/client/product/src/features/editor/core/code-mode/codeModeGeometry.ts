import type { ViewportState } from '@repo/engine/geometry';

export interface PipRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface PipBounds {
  readonly application: PipRect;
  readonly preview: PipRect;
}
export const PIP_ANCHORS = [
  'preview:top-left',
  'preview:top-right',
  'preview:bottom-left',
  'preview:bottom-right',
  'application:top-left',
  'application:top-right',
  'application:bottom-left',
  'application:bottom-right',
  'preview:middle-left',
  'preview:middle-right',
  'application:middle-left',
] as const;
export type PipAnchor = (typeof PIP_ANCHORS)[number];
const INSET = 12;
const SNAP_DISTANCE = 16;
const RATIO = 1.5;

export function clampPipRect(rect: PipRect, application: PipRect): PipRect {
  const marginX = Math.min(INSET, application.width / 2);
  const marginY = Math.min(INSET, application.height / 2);
  const width = Math.max(
    0,
    Math.min(
      rect.width,
      application.width - marginX * 2,
      (application.height - marginY * 2) * RATIO,
    ),
  );
  const height = width / RATIO;
  return {
    x: Math.max(
      application.x + marginX,
      Math.min(rect.x, application.x + application.width - marginX - width),
    ),
    y: Math.max(
      application.y + marginY,
      Math.min(rect.y, application.y + application.height - marginY - height),
    ),
    width,
    height,
  };
}

export function resolvePipRect(
  anchor: PipAnchor,
  bounds: PipBounds,
  size: Pick<PipRect, 'width' | 'height'>,
): PipRect {
  const box = anchor.startsWith('preview:')
    ? bounds.preview
    : bounds.application;
  const fitted = clampPipRect(
    { ...size, x: box.x, y: box.y },
    bounds.application,
  );
  return clampPipRect(
    {
      ...fitted,
      x: anchor.endsWith('right')
        ? box.x + box.width - fitted.width - INSET
        : box.x + INSET,
      y: anchor.includes(':bottom')
        ? box.y + box.height - fitted.height - INSET
        : anchor.includes(':middle-')
          ? box.y + (box.height - fitted.height) / 2
          : box.y + INSET,
    },
    bounds.application,
  );
}

export function nearestPipAnchor(
  rect: PipRect,
  bounds: PipBounds,
): PipAnchor | null {
  let best: PipAnchor = 'preview:bottom-right';
  let distance = Infinity;
  for (const anchor of PIP_ANCHORS) {
    const point = resolvePipRect(anchor, bounds, rect);
    const next = Math.hypot(rect.x - point.x, rect.y - point.y);
    if (next < distance) {
      best = anchor;
      distance = next;
    }
  }
  return distance <= SNAP_DISTANCE ? best : null;
}

/** Keep the same scene centre while fitting its design viewport into the PiP. */
export function fitPipViewport(
  viewport: ViewportState,
  visible: PipRect,
  size: Pick<PipRect, 'width' | 'height'>,
): ViewportState {
  if (
    visible.width <= 0 ||
    visible.height <= 0 ||
    size.width <= 0 ||
    size.height <= 0
  )
    return viewport;
  const ratio = Math.min(
    size.width / visible.width,
    size.height / visible.height,
  );
  return {
    x: size.width / 2 - (visible.x + visible.width / 2 - viewport.x) * ratio,
    y: size.height / 2 - (visible.y + visible.height / 2 - viewport.y) * ratio,
    scale: viewport.scale * ratio,
  };
}

/** Preserve the scene centre and its visible width, reversibly across different aspect ratios. */
export function resizePreviewViewport(
  viewport: ViewportState,
  before: Pick<PipRect, 'width' | 'height'>,
  after: Pick<PipRect, 'width' | 'height'>,
): ViewportState {
  const ratio = after.width / before.width;
  return {
    x: after.width / 2 - (before.width / 2 - viewport.x) * ratio,
    y: after.height / 2 - (before.height / 2 - viewport.y) * ratio,
    scale: viewport.scale * ratio,
  };
}
