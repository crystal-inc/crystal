import { useSyncExternalStore } from 'react';
import {
  Frame,
  File,
  Globe,
  Loader2,
  Plus,
  PlusSquare,
  X,
} from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  PAGE_TAB_WIDTH_CLASS_NAME,
  PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
} from './page-tabs/styles';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/** Resource tabs share one strip component in split and full layouts. */
export function TopBarSideTabs() {
  const editor = useEditorSpace();
  if (!editor?.sidePaneVisible) return null;

  return (
    <div
      role='tablist'
      aria-label='Side views'
      className='pointer-events-auto flex h-full min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden py-[6px]'
    >
      {editor.sidePane?.tabs.map((tab) => (
        <SideTab key={tab.adapter.descriptor.viewId} tab={tab} />
      ))}
      <button
        type='button'
        aria-label='New side view'
        title='New view'
        onClick={() => editor.openTools()}
        className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
      >
        <Plus aria-hidden='true' size={14} />
      </button>
    </div>
  );
}

const EMPTY_METADATA = { title: '', loading: false };
const noopSubscribe = () => () => {};
const emptyMetadata = () => EMPTY_METADATA;

function SideTab({ tab }: { tab: EditorPaneContent }) {
  const editor = useEditorSpace();
  const metadata = useSyncExternalStore(
    tab.adapter.subscribeMetadata ?? noopSubscribe,
    tab.adapter.getMetadata ?? emptyMetadata,
  );
  if (!editor) return null;
  const id = tab.adapter.descriptor.viewId;
  const title = metadata.title || tab.title || 'Untitled view';
  const active =
    editor.sidePane?.activeViewId === id &&
    editor.layout.maximizedPaneId !== 'main';
  const Icon = metadata.loading
    ? Loader2
    : tab.adapter.descriptor.resource.kind === 'tools'
      ? PlusSquare
      : tab.adapter.descriptor.resource.kind === 'browser'
        ? Globe
        : tab.adapter.canvasSession
          ? Frame
          : File;
  return (
    <div
      className={cn(
        'group relative flex min-w-0 items-center',
        PAGE_TAB_WIDTH_CLASS_NAME,
      )}
    >
      <button
        type='button'
        role='tab'
        aria-selected={active}
        title={title}
        onClick={() => editor.select(id)}
        className={cn(
          'flex w-full min-w-0 items-center gap-2 pl-3 pr-7 text-label font-[420] leading-[1.25]',
          PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          active
            ? PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME
            : 'text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
        )}
      >
        <Icon
          aria-hidden='true'
          size={13}
          className={cn('shrink-0', metadata.loading && 'animate-spin')}
        />
        <span className='truncate'>{title}</span>
      </button>
      <button
        type='button'
        aria-label={`Close ${title} view`}
        title='Close view'
        onClick={() => editor.close(id)}
        className={cn(
          'absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-foreground-secondary opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100',
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <X aria-hidden='true' size={12} strokeWidth={2} />
      </button>
    </div>
  );
}
