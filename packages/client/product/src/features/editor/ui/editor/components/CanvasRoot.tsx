import { lazy, Suspense, useRef, useMemo, type ReactNode } from 'react';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { useImageDragDetection } from '../hooks/useImageDragDetection';
import { EditorDevtools } from '@/features/editor/devtools/EditorDevtools';
import { RendererFatalOverlay } from './RendererFatalOverlay';

// Keep the build constant direct: the validated `env` object is runtime-created,
// which prevents Rolldown from eliminating this lazy import from normal builds.
const CanvasBackendDiagnostic = import.meta.env.MODE === 'e2e'
  ? lazy(() => import('@/features/e2e-fixtures/CanvasBackendDiagnostic')
      .then((module) => ({ default: module.CanvasBackendDiagnostic })))
  : null;
const E2EResetControls = import.meta.env.MODE === 'e2e'
  ? lazy(() => import('@/features/e2e-fixtures/E2EResetControls')
      .then((module) => ({ default: module.E2EResetControls })))
  : null;
const E2EEditorProbe = import.meta.env.MODE === 'e2e'
  ? lazy(() => import('@/features/e2e-fixtures/E2EEditorProbe')
      .then((module) => ({ default: module.E2EEditorProbe })))
  : null;
const E2ECreationSetupControls = import.meta.env.MODE === 'e2e'
  ? lazy(() => import('@/features/e2e-fixtures/E2ECreationSetupControls')
      .then((module) => ({ default: module.E2ECreationSetupControls })))
  : null;

/** render-core canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { isDraggingImage, handlers } = useImageDragDetection();
  // Inter is registered with both harfbuzzjs and `document.fonts` upstream in
  // `bootstrapBundledFonts` — by the time this component mounts the
  // render-core can paint Inter and the PM contenteditable can resolve the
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
      {CanvasBackendDiagnostic ? (
        <Suspense fallback={null}>
          <CanvasBackendDiagnostic />
        </Suspense>
      ) : null}
      {E2EResetControls ? (
        <Suspense fallback={null}>
          <E2EResetControls />
        </Suspense>
      ) : null}
      {E2EEditorProbe ? (
        <Suspense fallback={null}>
          <E2EEditorProbe />
        </Suspense>
      ) : null}
      {E2ECreationSetupControls ? (
        <Suspense fallback={null}>
          <E2ECreationSetupControls />
        </Suspense>
      ) : null}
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
        {/* DEV-only editor devtools (Cmd/Ctrl+Shift+P). Stripped from
            production by the build's import.meta.env.DEV dead-code elimination. */}
        {import.meta.env.DEV && <EditorDevtools />}
      </div>
    </CanvasContext>
  );
}
