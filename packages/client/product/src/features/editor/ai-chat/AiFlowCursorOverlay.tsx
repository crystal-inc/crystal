import { Cursor } from '@repo/ui-kit/icons';
import { useAiFlowDemoPresence } from './AiFlowDemoPresenceContext';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

function cursorScale(phase: string): number {
  return phase === 'pressed' || phase === 'dragging' ? 0.92 : 1;
}

/** Pointer-transparent task cursors projected over the renderer surface. */
export function AiFlowCursorOverlay() {
  const { runs } = useAiFlowDemoPresence();
  const surfaceWidth = useCanvasViewportSizeStore((state) => state.width);
  const surfaceHeight = useCanvasViewportSizeStore((state) => state.height);
  const visible = useCanvasViewportSizeStore((state) => state.visible);
  const viewportX = useViewportStore((state) => state.x);
  const viewportY = useViewportStore((state) => state.y);
  const viewportScale = useViewportStore((state) => state.scale);
  const clip =
    visible.width > 0 && visible.height > 0
      ? visible
      : { x: 0, y: 0, width: surfaceWidth, height: surfaceHeight };

  return (
    <div
      aria-hidden='true'
      data-ai-flow-cursor-layer
      className='pointer-events-none absolute z-30 overflow-hidden'
      style={{
        left: clip.x,
        top: clip.y,
        width: clip.width,
        height: clip.height,
      }}
    >
      {runs.map((run) => {
        const cursor = run.cursor;
        if (!cursor?.visible) return null;
        const x = cursor.point.x * viewportScale + viewportX - clip.x;
        const y = cursor.point.y * viewportScale + viewportY - clip.y;
        return (
          <Cursor
            key={run.taskId}
            aria-hidden='true'
            data-ai-flow-cursor={run.taskId}
            data-ai-flow-cursor-phase={cursor.phase}
            size={20}
            strokeWidth={2}
            className='pointer-events-none absolute left-0 top-0 drop-shadow-sm'
            style={{
              color: run.color,
              transform: `translate3d(${x}px, ${y}px, 0) scale(${cursorScale(cursor.phase)})`,
              transformOrigin: '2px 2px',
              willChange: 'transform',
            }}
          />
        );
      })}
    </div>
  );
}
