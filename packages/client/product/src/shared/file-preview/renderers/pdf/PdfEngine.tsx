import type { ComponentProps } from 'react';
import { localEngine } from '@embedpdf/engine';
import { fontsPlugin } from '@embedpdf/react/fonts';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { renderPlugin } from '@embedpdf/react/render';
import type { Viewer } from '@embedpdf/react/runtime';
import { selectionPlugin } from '@embedpdf/react/selection';
import { stagePlugin } from '@embedpdf/react/stage';
import {
  DocumentSurface,
  type DocumentRendererProps,
} from '../../DocumentSurface';

export function LoadingPdf({ onClose }: DocumentRendererProps) {
  return (
    <DocumentSurface onClose={onClose}>
      <p role='status' className='p-4'>
        Loading preview…
      </p>
    </DocumentSurface>
  );
}

/**
 * PDFium in a worker, with the Hebrew and Arabic fallback fonts the engine ships in the build.
 * Other scripts' fallback fonts load only when a shown page needs them (`PdfFallbackFontLoader`).
 */
export const createPdfEngine = () => localEngine();

/** The space between pages, in Stage world units. */
const PDF_PAGE_GAP = 16 * (96 / 72);

/**
 * The preview's own toolbar drives zoom and pages, and the preview surface owns pinch and
 * Ctrl-wheel, so the Stage keeps only scrolling: no gestures of its own that the other previews
 * lack, and a drag over the space between pages neither pans nor fights a click that closes.
 */
export const PDF_PLUGINS: ComponentProps<typeof Viewer>['plugins'] = [
  stagePlugin({
    zoom: { mode: 'fit-width' },
    padding: 16,
    // In world units, so the gap zooms with the pages: 16 px per PDF point of page scale, as
    // 2.x drew it. A page is `viewUnitsPerPoint` (96 / 72 on the web) world units per point.
    gap: PDF_PAGE_GAP,
    responsive: [],
    zoomGestures: false,
    panFallback: false,
    scrollChaining: false,
    scrollBehavior: 'instant',
  }),
  renderPlugin(),
  interactionPlugin(),
  // 2.x's highlight: opaque blue, multiplied over the page by `PdfPage`.
  selectionPlugin({ color: 'rgb(33, 150, 243)' }),
  fontsPlugin(),
];
