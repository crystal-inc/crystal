import type { ViewportState } from '@repo/engine/geometry';
import type { PipRect } from '@/shared/picture-in-picture/pipGeometry';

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

/** Cover the opening while keeping the rendered viewport's centre fixed. */
export function codeModeCanvasTransform(opening: PipRect, preview: PipRect) {
  const scale = Math.max(
    opening.width / Math.max(1, preview.width),
    opening.height / Math.max(1, preview.height),
  );
  return {
    scale,
    offsetX: (opening.width - preview.width * scale) / 2,
    offsetY: (opening.height - preview.height * scale) / 2,
  };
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
