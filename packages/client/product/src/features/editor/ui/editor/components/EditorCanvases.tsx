import { useCallback, type ReactNode } from 'react';
import { splitEditorWidth } from '@/features/editor/core/editor-space/splitEditorWidth';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import { Panel } from '@/shared/panel';
import { useCanvasSplitResize } from '@/features/editor/core/hooks/useCanvasSplitResize';
import { EditorSideTools } from './EditorSideTools';

export function EditorCanvases({ main }: { main: ReactNode }) {
  const editor = useEditorSpace();
  const visible = useCanvasSplitGeometry();
  const side = editor?.side;
  const split = editor?.sidePaneShown;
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
  const maximized = !!split && editor?.layout.maximizedPaneId === 'side';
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
        data-canvas-opening
        className='absolute inset-0 z-0 overflow-clip'
        style={{
          right: split ? `calc(100% - ${maximized ? mainEdge : splitX}px)` : 0,
          visibility: maximized ? 'hidden' : undefined,
        }}
      >
        {/* The pane is only an opening over the same full-window surface used
            beneath Tokens. Resizing it never allocates a new Main drawable. */}
        <div
          data-canvas-surface='window'
          className='absolute left-0 top-0 h-screen w-screen'
        >
          {main}
        </div>
      </div>
      {split && editor ? (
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
          <div className='absolute inset-0 overflow-hidden' ref={outlet}>
            {!side || side.adapter.descriptor.resource.kind === 'tools' ? (
              <EditorSideTools />
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
