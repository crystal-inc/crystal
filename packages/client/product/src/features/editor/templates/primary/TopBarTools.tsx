import {
  Maximize2,
  Minimize2,
  PanelRightClose,
  PlusSquare,
  Square,
} from '@repo/ui-kit/icons';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/** All side-space controls live beyond the titlebar separator. */
export function TopBarTools({ separated = true }: { separated?: boolean }) {
  const editor = useEditorSpace();
  if (!editor) return null;

  const hasViews = !!editor.sidePane?.tabs.length;
  const maximized = editor.layout.maximizedPaneId !== null;
  const restoreHidden = editor.sidePane?.hidden && hasViews;
  const entryLabel = restoreHidden ? 'Show side panel' : 'Open tools';

  return (
    <div className='flex shrink-0 items-center gap-1'>
      {separated ? <TopBarToolsSeparator /> : null}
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
            <span
              aria-hidden='true'
              className='relative flex size-4 items-center justify-center text-[9px] font-medium leading-none tabular-nums'
            >
              <Square
                size={16}
                strokeWidth={1.75}
                className='absolute inset-0'
              />
              {editor.sidePane?.tabs.length}
            </span>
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
          <OpenToolsButton
            label={entryLabel}
            expanded={editor.sidePaneVisible}
            onClick={() => (restoreHidden ? editor.show() : editor.openTools())}
          />
        </>
      )}
    </div>
  );
}

/** The rule that sets the side-space controls apart from the bar's actions. */
export function TopBarToolsSeparator() {
  return (
    <div
      role='separator'
      aria-orientation='vertical'
      className='mx-1 h-4 w-px shrink-0 bg-foreground/15'
    />
  );
}

/** The side space's entry: open the tools, or bring back a hidden side pane. */
export function OpenToolsButton({
  label = 'Open tools',
  expanded = false,
  onClick,
}: {
  label?: string;
  expanded?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      aria-controls='side-canvas-pane'
      onClick={onClick}
      className={`${TOP_BAR_ICON_BUTTON_CLASS_NAME} aria-expanded:bg-app-control-hover aria-expanded:text-foreground`}
    >
      <PlusSquare aria-hidden='true' size={16} strokeWidth={1.75} />
    </button>
  );
}
