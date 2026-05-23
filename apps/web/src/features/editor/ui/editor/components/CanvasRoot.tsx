import { useRef, useMemo, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';
import { bootstrapCanvasKitFonts } from '@/features/editor/core/fonts/bootstrapCanvasKitFonts';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { useImageDragDetection } from '../hooks/useImageDragDetection';

/** PixiJS canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { isDraggingImage, handlers } = useImageDragDetection();

  useMountEffect(() => {
    loadGoogleFont('Inter', [100, 200, 300, 400, 500, 600, 700, 800, 900]);
    // Register the bundled Inter TTF with CanvasKit + the browser FontFace
    // API. The engine's TextShape requires a registered Skia typeface before
    // any glyph rasterizes — TextShape skips runs whose family isn't yet
    // registered and the next recompute picks up the now-registered face.
    // `.catch()` so a transient bootstrap failure (e.g. network glitch on
    // the bundled TTF) doesn't surface as an unhandled rejection. The
    // bootstrap function itself resets its memoized promise on failure so
    // a future caller can retry — for now we just log; UI-level retry is
    // a follow-up if user reports come in.
    bootstrapCanvasKitFonts().catch((err) => {
      console.error('[EditorCanvasRoot] CanvasKit font bootstrap failed:', err);
    });
  });

  // Engine lifecycle + preview consumer + viewport-size tracking. All
  // container-mount concerns live behind this hook.
  useCanvasEngine(containerRef);

  const value: CanvasContextValue = useMemo(() => ({
    state: { isDraggingImage },
    actions: {},
    meta: {},
  }), [isDraggingImage]);

  return (
    <CanvasContext value={value}>
      <div
        ref={containerRef}
        className="absolute inset-0"
        onDragEnter={handlers.onDragEnter}
        onDragLeave={handlers.onDragLeave}
        onDrop={handlers.onDrop}
      >
        {children}
      </div>
    </CanvasContext>
  );
}
