import {
  clampPipRect,
  EMPTY_PIP_RECT,
  nearestPipAnchor,
  pipDropEdge,
  PIP_HANDLE_HEIGHT,
  PIP_INSET,
  resolvePipRect,
  samePipRect,
  type PipAnchor,
  type PipBounds,
  type PipEdge,
  type PipRect,
  type TuckedPip,
} from './pipGeometry';

type Position = Pick<PipRect, 'x' | 'y'>;
type Size = Pick<PipRect, 'width' | 'height'>;
export interface SavedPipPlacement {
  readonly anchor: PipAnchor | null;
  readonly size: Size;
  readonly offset: Position;
  readonly tucked: TuckedPip | null;
}
export type PipAnimation = (update: (progress: number) => void) => () => void;

/** Owns placement independently of the content displayed in the window. */
export function createPipPlacement({
  anchors,
  initialAnchor,
  notify,
  animate,
  initial,
}: {
  anchors: readonly PipAnchor[];
  initialAnchor: PipAnchor;
  notify: () => void;
  animate?: PipAnimation;
  initial?: SavedPipPlacement;
}) {
  let bounds: PipBounds = {
    application: EMPTY_PIP_RECT,
    preview: EMPTY_PIP_RECT,
  };
  let pendingRestore = initial;
  let size = initial?.size ?? { width: 300, height: 200 };
  let anchor = initial ? initial.anchor : initialAnchor;
  let rect = EMPTY_PIP_RECT;
  // Keep a valid resting rect while the live opening crosses the window edge.
  let opening = rect;
  let tucked: TuckedPip | null = null;
  let handlePull = 0;
  let motion: { cancel?: () => void } | null = null;

  const edgeX = (side: PipEdge) =>
    bounds.application.x + (side === 'right' ? bounds.application.width : 0);
  const restingOpening = () =>
    tucked
      ? {
          ...rect,
          x: edgeX(tucked.edge) - (tucked.edge === 'left' ? rect.width : 0),
        }
      : rect;
  const placeHandle = (edge: PipEdge, y: number): TuckedPip => {
    const { application } = bounds;
    const halfHandle = Math.min(PIP_HANDLE_HEIGHT / 2, application.height / 2);
    const centerY = Math.max(
      application.y + halfHandle,
      Math.min(y, application.y + application.height - halfHandle),
    );
    rect = clampPipRect(
      { ...rect, x: edgeX(edge), y: centerY - rect.height / 2 },
      application,
    );
    return { edge, centerY };
  };
  const settle = () => {
    const current = motion;
    motion = null;
    handlePull = 0;
    current?.cancel?.();
    opening = restingOpening();
  };
  const place = (next: PipRect) => {
    if (samePipRect(opening, next)) return;
    rect = next;
    opening = next;
    notify();
  };
  const slide = (next: TuckedPip | null) => {
    const from = opening;
    settle();
    tucked = next;
    const to = restingOpening();
    if (animate && !samePipRect(from, to)) {
      const current: NonNullable<typeof motion> = {};
      motion = current;
      opening = from;
      const cancel = animate((progress) => {
        if (motion !== current) return;
        if (progress >= 1) {
          motion = null;
          opening = to;
        } else {
          opening = {
            ...to,
            x: from.x + (to.x - from.x) * progress,
            y: from.y + (to.y - from.y) * progress,
          };
        }
        notify();
      });
      if (motion === current) current.cancel = cancel;
      else cancel();
    } else {
      opening = to;
    }
    notify();
  };

  return {
    capture(): SavedPipPlacement {
      return (
        pendingRestore ?? {
          anchor,
          size,
          offset: {
            x: rect.x - bounds.application.x,
            y: rect.y - bounds.application.y,
          },
          tucked: tucked
            ? { ...tucked, centerY: tucked.centerY - bounds.application.y }
            : null,
        }
      );
    },
    getBounds: () => bounds,
    getRect: () => rect,
    getOpeningRect: () => opening,
    getTucked: () => tucked,
    isSliding: () => motion !== null || handlePull > 0,
    settle,
    setBounds(next: PipBounds, beforeChange?: () => void) {
      if (
        samePipRect(bounds.application, next.application) &&
        samePipRect(bounds.preview, next.preview)
      )
        return;
      beforeChange?.();
      bounds = next;
      const { application } = bounds;
      const restored =
        application.width > 0 && application.height > 0
          ? pendingRestore
          : undefined;
      if (restored) {
        pendingRestore = undefined;
        rect = {
          ...rect,
          x: application.x + restored.offset.x,
          y: application.y + restored.offset.y,
        };
      }
      rect = anchor
        ? resolvePipRect(anchor, bounds, size)
        : clampPipRect({ ...rect, ...size }, application);
      if (restored?.tucked) {
        const { edge, centerY } = restored.tucked;
        tucked = placeHandle(edge, application.y + centerY);
      } else if (tucked) tucked = placeHandle(tucked.edge, tucked.centerY);
      settle();
      notify();
    },
    move(position: Position) {
      if (tucked || motion) return;
      anchor = null;
      rect = clampPipRect({ ...rect, ...position }, bounds.application);
      const x = Math.max(
        edgeX('left') - rect.width,
        Math.min(position.x, edgeX('right')),
      );
      const next = x === rect.x ? rect : { ...rect, x };
      if (samePipRect(opening, next)) return;
      opening = next;
      notify();
    },
    resize(next: Size, position: Position) {
      if (tucked || motion) return;
      size = next;
      anchor = null;
      place(clampPipRect({ ...next, ...position }, bounds.application));
    },
    park(edge = pipDropEdge(opening, bounds.application)) {
      if (tucked || motion) return;
      if (edge) {
        anchor = null;
        slide(placeHandle(edge, rect.y + rect.height / 2));
        return;
      }
      anchor = nearestPipAnchor(rect, bounds, anchors);
      const next = anchor ? resolvePipRect(anchor, bounds, size) : rect;
      if (opening.x !== rect.x) {
        rect = next;
        slide(null);
      } else {
        place(next);
      }
    },
    moveHandle(centerY: number, pull: number) {
      if (!tucked || motion) return;
      const { width } = bounds.application;
      const distance = Math.min(pull, width - Math.min(PIP_INSET, width / 2));
      const next = placeHandle(tucked.edge, centerY);
      if (next.centerY === tucked.centerY && distance === handlePull) return;
      tucked = next;
      handlePull = distance;
      const offscreen = restingOpening();
      const x = offscreen.x + (tucked.edge === 'left' ? distance : -distance);
      const pulled = { ...offscreen, x };
      if (!samePipRect(opening, pulled)) opening = pulled;
      notify();
    },
    dropHandle() {
      if (!handlePull) return;
      rect = clampPipRect(opening, bounds.application);
      slide(null);
    },
    reveal() {
      if (tucked) slide(null);
    },
  };
}
