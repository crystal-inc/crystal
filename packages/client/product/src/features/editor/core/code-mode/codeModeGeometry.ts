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
