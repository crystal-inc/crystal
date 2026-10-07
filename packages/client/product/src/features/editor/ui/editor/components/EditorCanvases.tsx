import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import type { ReactNode } from 'react';

export function EditorCanvases({ main }: { main: ReactNode }) {
  const editor = useEditorSpace();
  const visible = useCanvasSplitGeometry();
  const side = editor?.side;
  const rect =
    visible.width > 0
      ? visible
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const splitX = rect.x + (rect.width * 2) / 3;
  return (
    <>
      <div
        className='absolute inset-0 z-0'
        style={{ right: side ? `calc(100% - ${splitX}px)` : 0 }}
      >
        {main}
      </div>
      {side ? (
        <div
          className='absolute z-0 overflow-hidden border-l border-border'
          style={{
            left: splitX,
            top: rect.y,
            width: rect.width / 3,
            height: rect.height,
          }}
        >
          {side.render}
          <button
            type='button'
            aria-label='Close side canvas'
            onClick={editor.close}
            className='absolute left-2 top-2 z-40 rounded bg-background px-2 py-1 text-label'
          >
            Close
          </button>
        </div>
      ) : null}
    </>
  );
}
