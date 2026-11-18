import { useCallback } from 'react';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { emptyCanvasMarkSize } from '@/features/editor/core/empty-canvas/emptyCanvasMark';
import { mountEmptyCanvasMark } from '@/features/editor/core/empty-canvas/mountEmptyCanvasMark';

const GUIDED_MARK_OFFSET_Y = -24;

/** The renderer draws the first-use mark underneath all canvas chrome. */
export function EmptyCanvasIntro({ instruction }: { instruction?: string }) {
  const session = useCanvasSession();
  const attach = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      const offsetY = instruction ? GUIDED_MARK_OFFSET_Y : 0;
      const release = mountEmptyCanvasMark(session, offsetY);
      if (!instruction) return release;

      const viewportSize = session.binding.state.viewportSize;
      const position = ({
        width,
        visible,
      }: ReturnType<typeof viewportSize.getState>) => {
        element.style.left = `${visible.x + visible.width / 2}px`;
        element.style.top = `${visible.y + visible.height / 2 + offsetY + emptyCanvasMarkSize(width) / 2 + 8}px`;
        element.style.width = `${visible.width}px`;
      };
      position(viewportSize.getState());
      const unsubscribe = viewportSize.subscribe(position);
      return () => {
        unsubscribe();
        release();
      };
    },
    [session, instruction],
  );
  return instruction ? (
    <p
      ref={attach}
      role='status'
      className='pointer-events-none absolute z-20 -translate-x-1/2 px-4 text-center text-label text-app-label-muted'
      data-empty-canvas-intro=''
    >
      {instruction}
    </p>
  ) : (
    <span ref={attach} hidden data-empty-canvas-intro='' />
  );
}
