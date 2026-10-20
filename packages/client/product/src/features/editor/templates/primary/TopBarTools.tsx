import {
  Maximize2,
  Minimize2,
  PanelRightClose,
  PlusSquare,
} from '@repo/ui-kit/icons';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  TOP_BAR_SEPARATOR_CLASS_NAME,
} from './topBarStyles';
import { SideViewCount } from './side-views/SideViewCount';

/** All side-space controls live beyond the titlebar separator. */
export function TopBarTools({ separated = true }: { separated?: boolean }) {
  const editor = useEditorSpace();
  if (!editor) return null;

  const viewCount = editor.sidePane?.tabs.length ?? 0;
  const hasViews = viewCount > 0;
  const maximized = editor.layout.maximizedPaneId !== null;
  const restoreHidden = editor.sidePane?.hidden && hasViews;
  const entryLabel = restoreHidden ? 'Show side panel' : 'Open tools';

  return (
    <div className='flex shrink-0 items-center gap-1.5'>
      {separated ? (
        <div
          role='separator'
          aria-orientation='vertical'
          className={TOP_BAR_SEPARATOR_CLASS_NAME}
        />
      ) : null}
      <div className='flex shrink-0 items-center gap-1'>
        {editor.sidePaneVisible && hasViews ? (
          <>
            <button
              type='button'
              aria-label={maximized ? 'Restore split' : 'Maximize side view'}
              title={maximized ? 'Restore split' : 'Maximize side view'}
              disabled={!editor.side && !maximized}
              onClick={() => (maximized ? editor.restore() : editor.maximize())}
              className={`${TOP_BAR_ICON_BUTTON_CLASS_NAME} disabled:opacity-40 disabled:pointer-events-none`}
            >
              {maximized ? (
                <Minimize2 aria-hidden='true' size={16} strokeWidth={1.75} />
              ) : (
                <Maximize2 aria-hidden='true' size={16} strokeWidth={1.75} />
              )}
            </button>
            <button
              type='button'
              aria-label='Hide side panel'
              title='Hide side panel'
              aria-controls='side-canvas-pane'
              onClick={() => editor.hide()}
              className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
            >
              <SideViewCount count={viewCount} />
            </button>
          </>
        ) : (
          <>
            {editor.sidePaneVisible ? (
              <button
                type='button'
                aria-label='Hide side panel'
                title='Hide side panel'
                onClick={() => editor.hide()}
                className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
              >
                <PanelRightClose
                  aria-hidden='true'
                  size={16}
                  strokeWidth={1.75}
                />
              </button>
            ) : null}
            <button
              type='button'
              aria-label={entryLabel}
              title={entryLabel}
              aria-expanded={editor.sidePaneVisible}
              aria-controls='side-canvas-pane'
              onClick={() =>
                restoreHidden ? editor.show() : editor.openTools()
              }
              className={`${TOP_BAR_ICON_BUTTON_CLASS_NAME} aria-expanded:bg-app-control-hover aria-expanded:text-foreground`}
            >
              {hasViews ? (
                <SideViewCount count={viewCount} />
              ) : (
                <PlusSquare aria-hidden='true' size={16} strokeWidth={1.75} />
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
