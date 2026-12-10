import { useState } from 'react';
import { useStage, useStageState } from '@embedpdf/react/stage';
import type { RendererZoom } from '../../DocumentSurface';
import { PREVIEW_ZOOM_RANGE } from '../../previewStage';

type StageApi = ReturnType<typeof useStage>;

/**
 * Zoom a PDF the way every other preview zooms: relative to its fitted width, within the same
 * range, and back to the fit (which follows the window again) when the steps return to it.
 */
function pdfZoomOf(stage: StageApi): Omit<RendererZoom, 'fitted'> {
  /** The fit-width level, read whenever the Stage is fitted; a zoom is relative to it. */
  let fitLevel: number | null = null;
  return {
    fit: () => stage.fitWidth(),
    zoomBy(factor, anchor) {
      const level = stage.getZoomLevel();
      if (stage.getZoomMode() === 'fit-width') fitLevel = level;
      const fit = fitLevel ?? level;
      const relative = Math.min(
        PREVIEW_ZOOM_RANGE.max,
        Math.max(PREVIEW_ZOOM_RANGE.min, (level * factor) / fit),
      );
      const size = stage.getViewportSize();
      const around = anchor && {
        x: anchor.x + size.width / 2,
        y: anchor.y + size.height / 2,
      };
      if (Math.abs(relative - 1) < 1e-6)
        stage.zoomTo({ mode: 'fit-width' }, { around });
      else stage.zoomTo(fit * relative, { around });
    },
  };
}

/** The open document's zoom, for the preview's toolbar and pinch input; its calls never change. */
export function usePdfZoom(): RendererZoom {
  const stage = useStage();
  const [zoom] = useState(() => pdfZoomOf(stage));
  const fitted = useStageState((state) => state.zoomMode === 'fit-width');
  return { ...zoom, fitted };
}
