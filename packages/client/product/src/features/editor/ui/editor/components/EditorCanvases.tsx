import { useCallback, type ReactNode } from 'react';
import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import { Panel } from '@/shared/panel';
import { useCanvasSplitResize } from '@/features/editor/core/hooks/useCanvasSplitResize';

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
  const widths = splitEditorWidth(rect.width, editor?.layout);
  const resize = useCanvasSplitResize(rect.width);
  const splitX = rect.x + widths.main;
  const maximized = !!side && editor?.layout.maximizedPaneId === 'side';
  // Hidden Main retains a valid positive host rect. Native visibility, never a
  // zero-sized output, suppresses its surface during another pane's maximize.
  const mainEdge =
    rect.x +
    splitEditorWidth(
      rect.width,
      editor ? { ...editor.layout, maximizedPaneId: null } : undefined,
    ).main;
  return (
    <>
      <div
        role='region'
        aria-label='Main canvas pane'
        aria-hidden={maximized || undefined}
        inert={maximized}
        className='absolute inset-0 z-0'
        style={{
          right: side ? `calc(100% - ${maximized ? mainEdge : splitX}px)` : 0,
          visibility: maximized ? 'hidden' : undefined,
        }}
      >
        {main}
      </div>
      {side ? (
        <div
          id='side-canvas-pane'
          role='region'
          aria-label='Side canvas pane'
          className='absolute z-0'
          style={{
            left: splitX,
            top: rect.y,
            width: widths.side,
            height: rect.height,
          }}
        >
          <Panel.Provider {...resize}>
            {maximized ? null : (
              <Panel.ResizeHandle
                label='Resize side canvas'
                controls='side-canvas-pane'
                showSeparator
              />
            )}
          </Panel.Provider>
          <div
            className='absolute inset-x-0 bottom-0 top-9 overflow-hidden'
            ref={outlet}
          />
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
              aria-label={maximized ? 'Restore split' : 'Maximize side canvas'}
              onClick={() => (maximized ? editor.restore() : editor.maximize())}
              className='px-2 text-label'
            >
              {maximized ? 'Restore' : 'Maximize'}
            </button>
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
