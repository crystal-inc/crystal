import { lazy, Suspense, useRef, useMemo, type ReactNode } from 'react';
import { usePageCanvasBackground } from '@/features/editor/core/hooks/usePageCanvasBackground';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import {
  CanvasContext,
  type CanvasContextValue,
} from '../canvas/CanvasContext';
import { useImageDragDetection } from '../hooks/useImageDragDetection';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { getClientHost } from '@/platform';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { useOverlayDismissCapture } from '@repo/ui-kit/overlays';

// Keep the build constant direct: the validated `env` object is runtime-created,
// which prevents Rolldown from eliminating this lazy import from normal builds.
const E2EBridge =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/E2EBridge').then((module) => ({
          default: module.E2EBridge,
        })),
      )
    : null;
const CandidateRenderE2EBridge =
  import.meta.env.VITE_E2E === 'true'
    ? lazy(() =>
        import('@/features/e2e-fixtures/candidate-render/CandidateRenderE2EBridge').then(
          (module) => ({ default: module.CandidateRenderE2EBridge }),
        ),
      )
    : null;

/** render-core canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayDismiss = useOverlayDismissCapture();
  const { isDraggingImage, handlers } = useImageDragDetection();
  const { background } = usePageCanvasBackground();
  const { theme } = useTheme();
  const paintsDomBackground = getClientHost().renderer.kind === 'wasm';
  const canvasColor = resolveWorkSurfaceColor(background.color, theme);
  // Inter is registered with both harfbuzzjs and `document.fonts` upstream in
  // `bootstrapBundledFonts` — by the time this component mounts the
  // render-core can paint Inter and the PM contenteditable can resolve the
  // CSS face. No per-mount font-loading work belongs here.

  // Engine lifecycle + preview consumer + viewport-size tracking. All
  // container-mount concerns live behind this hook.
  const session = useCanvasSession();
  const pendingColor = session.main
    ? resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme)
    : canvasColor;
  const editorSpace = useEditorSpace();
  const focus = () =>
    editorSpace?.focus(
      session.main
        ? editorSpace.getMainCanvasViewId()
        : session.descriptor.viewId,
    );
  useCanvasEngine(containerRef, session.signal, session);

  const value: CanvasContextValue = useMemo(
    () => ({
      state: { isDraggingImage },
      actions: {},
      meta: {},
    }),
    [isDraggingImage],
  );

  return (
    <CanvasContext value={value}>
      {E2EBridge && session.main ? (
        <Suspense fallback={null}>
          <E2EBridge />
        </Suspense>
      ) : null}
      {CandidateRenderE2EBridge && session.main ? (
        <Suspense fallback={null}>
          <CandidateRenderE2EBridge />
        </Suspense>
      ) : null}
      <div
        ref={containerRef}
        data-canvas-view={session.descriptor.viewId}
        onPointerDownCapture={(event) => {
          overlayDismiss.onPointerDownCapture(event);
          if (!event.defaultPrevented) focus();
        }}
        onDropCapture={focus}
        className='absolute inset-0'
        style={{
          // A canvas cannot scroll when PM asks to reveal a caret. Clip its
          // owned DOM overlays at the same surface boundary as native output.
          overflow: 'clip',
          backgroundColor: paintsDomBackground
            ? canvasColor
            : `var(--native-canvas-reveal, ${pendingColor})`,
        }}
        onDragEnter={handlers.onDragEnter}
        onDragLeave={handlers.onDragLeave}
        onDrop={handlers.onDrop}
      >
        <ReactProfilerBoundary id='canvas'>{children}</ReactProfilerBoundary>
        {/* The render-core fatal state is NOT mounted here — this container sits
            inside the shell's `z-0` canvas layer, whose stacking context would
            pin the message under the chrome drawn over it. It belongs to the
            shell layout; see RendererFatalOverlay. */}
      </div>
    </CanvasContext>
  );
}
