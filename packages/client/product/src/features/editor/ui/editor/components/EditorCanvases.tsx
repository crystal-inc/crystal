import { useCallback } from 'react';
import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import type { ReactNode } from 'react';

export function EditorCanvases({ main }: { main: ReactNode }) {
  const editor = useEditorSpace();
  const visible = useCanvasSplitGeometry();
  const side = editor?.side;
  const publishOutlet = editor?.publishOutlet;
  const outlet = useCallback(
    (element: HTMLDivElement | null) => publishOutlet?.('side', element),
    [publishOutlet],
  );
  const rect =
    visible.width > 0
      ? visible
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const widths = splitEditorWidth(rect.width);
  const splitX = rect.x + widths.main;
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
            width: widths.side,
            height: rect.height,
          }}
        >
          <div className='absolute inset-x-0 bottom-0 top-9' ref={outlet} />
          <div
            role='tablist'
            aria-label='Side canvases'
            className='absolute inset-x-0 top-0 z-40 flex h-9 items-center gap-1 overflow-x-auto bg-background'
          >
            {editor.sidePane?.tabs.map((tab) => (
              <div
                key={tab.adapter.descriptor.viewId}
                className='flex shrink-0 items-center'
              >
                <button
                  type='button'
                  role='tab'
                  aria-selected={tab === side}
                  onClick={() => editor.select(tab.adapter.descriptor.viewId)}
                  className='rounded px-2 py-1 text-label'
                >
                  {tab.title ?? 'Canvas'}
                </button>
                <button
                  type='button'
                  aria-label={`Close ${tab.title ?? 'Canvas'} view`}
                  onClick={() => editor.close(tab.adapter.descriptor.viewId)}
                  className='px-1 text-label'
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type='button'
              aria-label='Hide side panel'
              onClick={() => editor.hide()}
              className='px-2 text-label'
            >
              Hide
            </button>
          </div>
          <button
            type='button'
            aria-label='Close side canvas'
            onClick={() => editor.close()}
            className='absolute left-2 top-11 z-40 rounded bg-background px-2 py-1 text-label'
          >
            Close
          </button>
        </div>
      ) : editor?.sidePane?.hidden ? (
        <button
          type='button'
          aria-label='Show side panel'
          onClick={() => editor.show()}
          className='absolute right-2 top-2 z-40 rounded bg-background px-2 py-1 text-label'
        >
          Show side panel
        </button>
      ) : null}
    </>
  );
}
