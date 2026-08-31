import { useAiFlowDemoPresence } from './AiFlowDemoPresenceContext';
import { AiFlowCursorGlyph } from './AiFlowCursorGlyph';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

function cursorScale(phase: string): number {
  return phase === 'pressed' || phase === 'dragging' ? 0.94 : 1;
}

/** Pointer-transparent task cursors projected over the renderer surface. */
export function AiFlowCursorOverlay() {
  const { presences } = useAiFlowDemoPresence();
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
      {presences.map((presence, index) => {
        const cursor = presence.cursor;
        if (presence.status !== 'working' || !cursor?.visible) return null;
        const x = cursor.point.x * viewportScale + viewportX - clip.x;
        const y = cursor.point.y * viewportScale + viewportY - clip.y;
        return (
          <div
            key={`${presence.taskId}:${presence.subagentId}`}
            data-ai-flow-cursor={presence.subagentId}
            data-ai-flow-cursor-phase={cursor.phase}
            className='pointer-events-none absolute left-0 top-0'
            style={{
              transform: `translate3d(${x}px, ${y}px, 0)`,
              willChange: 'transform',
            }}
          >
            <div
              data-ai-flow-cursor-tilt
              style={{
                transform: `rotate(${cursor.tilt ?? 0}deg) translateY(-1px)`,
                transformOrigin: '3px 3px',
                willChange: 'transform',
              }}
            >
              <div
                data-ai-flow-cursor-idle
                className={`${cursor.phase === 'released' ? 'ai-flow-cursor-idle' : ''} motion-reduce:animate-none`}
                style={{ animationDelay: `${index * -380}ms` }}
              >
                <div
                  data-ai-flow-cursor-press
                  className='transition-transform duration-100 ease-out motion-reduce:transition-none'
                  style={{
                    transform: `scale(${cursorScale(cursor.phase)})`,
                    transformOrigin: '3px 3px',
                  }}
                >
                  <div className='relative h-6 w-6 drop-shadow-sm'>
                    <AiFlowCursorGlyph
                      size={24}
                      strokeWidth={4.5}
                      className='absolute inset-0 block text-white dark:text-[#111318]'
                    />
                    <AiFlowCursorGlyph
                      size={24}
                      strokeWidth={1.5}
                      className='absolute inset-0 block text-[#111318] dark:text-white'
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
