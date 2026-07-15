import { useRef, useMemo, type ReactNode } from 'react';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { useImageDragDetection } from '../hooks/useImageDragDetection';
import { RenderProfilerOverlay } from '@/features/editor/devtools/profiler/RenderProfilerOverlay';
import { RendererFatalOverlay } from './RendererFatalOverlay';

/** render-core canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { isDraggingImage, handlers } = useImageDragDetection();
  // Inter is registered with both harfbuzzjs (SDF) AND `document.fonts`
  // (CSS @font-face / Canvas2D measurement) upstream in
  // `bootstrapBundledFonts` — by the time this component mounts the
  // canvas can paint Inter and the PM contenteditable can resolve the
  // CSS face. No per-mount font-loading work belongs here.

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
        {/* Visible typed fatal state when render-core can't run (no fallback rung). */}
        <RendererFatalOverlay />
        {/* DEV-only render-core perf overlay (Cmd/Ctrl+Shift+P). Stripped from
            production by the build's import.meta.env.DEV dead-code elimination. */}
        {import.meta.env.DEV && <RenderProfilerOverlay />}
      </div>
    </CanvasContext>
  );
}
