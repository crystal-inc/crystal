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
export type PipEdge = 'left' | 'right';
export interface TuckedPip {
  readonly edge: PipEdge;
  readonly centerY: number;
}
export type PipAnchor =
  `${keyof PipBounds}:${'top' | 'middle' | 'bottom'}-${PipEdge}`;
export const EMPTY_PIP_RECT: PipRect = { x: 0, y: 0, width: 0, height: 0 };
export const PIP_INSET = 12;
export const PIP_ASPECT_RATIO = 1.5;
export const PIP_HANDLE_HEIGHT = 44;
const SNAP_DISTANCE = 32;

export const samePipRect = (a: PipRect, b: PipRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export function clampPipRect(rect: PipRect, application: PipRect): PipRect {
  const marginX = Math.min(PIP_INSET, application.width / 2);
  const marginY = Math.min(PIP_INSET, application.height / 2);
  const width = Math.max(
    0,
    Math.min(
      rect.width,
      application.width - marginX * 2,
      (application.height - marginY * 2) * PIP_ASPECT_RATIO,
    ),
  );
  const height = width / PIP_ASPECT_RATIO;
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
        ? box.x + box.width - fitted.width - PIP_INSET
        : box.x + PIP_INSET,
      y: anchor.includes(':bottom')
        ? box.y + box.height - fitted.height - PIP_INSET
        : anchor.includes(':middle-')
          ? box.y + (box.height - fitted.height) / 2
          : box.y + PIP_INSET,
    },
    bounds.application,
  );
}

export function nearestPipAnchor(
  rect: PipRect,
  bounds: PipBounds,
  anchors: readonly PipAnchor[],
): PipAnchor | null {
  let best: PipAnchor | null = null;
  let distance = Infinity;
  for (const anchor of anchors) {
    const point = resolvePipRect(anchor, bounds, rect);
    const next = Math.hypot(rect.x - point.x, rect.y - point.y);
    if (next < distance) {
      best = anchor;
      distance = next;
    }
  }
  return distance <= SNAP_DISTANCE ? best : null;
}

export function pipDropEdge(
  rect: PipRect,
  application: PipRect,
): PipEdge | undefined {
  const center = rect.x + rect.width / 2;
  if (center < application.x) return 'left';
  if (center > application.x + application.width) return 'right';
}
