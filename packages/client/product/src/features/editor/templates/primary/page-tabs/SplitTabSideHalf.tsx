import { Check, ChevronDown, X } from '@repo/ui-kit/icons';
import { PageTabLabel } from './PageTabLabel';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  SideViewIcon,
  SideViewAgentWorkIndicator,
  useSideViewPresentation,
} from '../side-views/sideViewPresentation';
import {
  PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME,
  PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
  PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME,
  PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
} from './styles';

const HALF_CONTROL_CLASS_NAME =
  'absolute top-1/2 z-30 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-foreground-secondary transition-[opacity,color,background-color] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground';

/**
 * The right half of the split tab: the side pane's ACTIVE view, named and
 * iconned exactly as its own tab would be.
 *
 * The side pane can hold several views but the split tab shows one, so the
 * rest are reached through the chevron's menu — switch to one, close any of
 * them, or open a new one — which is what replaces the separate side tab strip
 * the titlebar used to carry beside the split.
 */
export function SplitTabSideHalf({
  connected,
  active,
  onBeforeSelect,
}: {
  connected: boolean;
  /** Whether the side pane is the one the keyboard acts on. */
  active: boolean;
  /** Brings the split's own page back first, when another page is on screen. */
  onBeforeSelect?: () => void;
}) {
  const editor = useEditorSpace();
  const sidePane = editor?.sidePane;
  const tab = sidePane?.tabs.find(
    (candidate) =>
      candidate.adapter.descriptor.viewId === sidePane.activeViewId,
  );
  if (!editor || !sidePane || !tab) return null;
  return (
    <SideHalf
      tab={tab}
      tabs={sidePane.tabs}
      connected={connected}
      active={active}
      onSelect={(viewId) => {
        onBeforeSelect?.();
        editor.select(viewId);
      }}
      onClose={editor.close}
      onNewView={() => editor.openTools()}
    />
  );
}

function SideHalf({
  tab,
  tabs,
  connected,
  active,
  onSelect,
  onClose,
  onNewView,
}: {
  tab: EditorPaneContent;
  tabs: readonly EditorPaneContent[];
  connected: boolean;
  active: boolean;
  onSelect: (viewId: string) => void;
  onClose: (viewId: string) => void;
  onNewView: () => void;
}) {
  const presentation = useSideViewPresentation(tab);
  const id = tab.adapter.descriptor.viewId;
  const { title } = presentation;

  return (
    <span className='group/side relative flex h-full min-w-0 flex-1 items-center'>
      <button
        type='button'
        role='tab'
        // The side view is on screen beside the page, so it is as selected as
        // the page is; which of the two the keyboard acts on is a separate
        // fact, published below.
        aria-selected
        data-active-pane={active}
        // Named as the side VIEW it is: it sits in the Pages strip, where the
        // bare title would read as a second page of that name — and a page
        // opened beside Main is titled exactly like its own page tab.
        aria-label={`Side view: ${title}`}
        title={title}
        onClick={() => onSelect(id)}
        className={cn(
          // Room on the right for the close control and the chevron, so a long
          // title ellipsises where the controls begin.
          'flex w-full min-w-0 items-center gap-1.5 pl-3 pr-12 text-label font-[420] leading-[1.25] transition-[color,background-color]',
          connected
            ? PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME
            : [
                PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
                'hover:bg-[var(--page-tab-hover-bg)]',
              ],
          active
            ? PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME
            : PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        {presentation.compact === 'title' ? null : (
          <SideViewIcon presentation={presentation} />
        )}
        {presentation.compact === 'icon' ? null : (
          <PageTabLabel>{title}</PageTabLabel>
        )}
        <SideViewAgentWorkIndicator tab={tab} />
      </button>
      <button
        type='button'
        aria-label={`Close side view: ${title}`}
        title='Close view'
        onClick={(event) => {
          event.stopPropagation();
          onClose(id);
        }}
        className={cn(
          // Hover only, as on a page tab; `focus-visible` keeps it reachable.
          'right-7 opacity-0 group-hover/side:opacity-100 focus-visible:opacity-100',
          HALF_CONTROL_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <X aria-hidden='true' size={12} strokeWidth={2} />
      </button>
      <span className='absolute right-1.5 top-1/2 z-30 -translate-y-1/2'>
        <ContextMenu>
          <ContextMenu.ButtonTrigger
            label='Side views'
            className={cn(
              'flex size-5 items-center justify-center rounded-md text-foreground-secondary transition-[color,background-color] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
              PAGE_STRIP_FOCUS_RING_CLASS_NAME,
            )}
          >
            <ChevronDown aria-hidden='true' size={12} strokeWidth={2} />
          </ContextMenu.ButtonTrigger>
          <ContextMenu.Content>
            {tabs.map((view) => (
              <SideViewMenuItem
                key={view.adapter.descriptor.viewId}
                tab={view}
                current={view === tab}
                onSelect={onSelect}
              />
            ))}
            <ContextMenu.Separator />
            <ContextMenu.Sub>
              <ContextMenu.SubTrigger>Close view</ContextMenu.SubTrigger>
              <ContextMenu.SubContent>
                {tabs.map((view) => (
                  <SideViewCloseItem
                    key={view.adapter.descriptor.viewId}
                    tab={view}
                    onClose={onClose}
                  />
                ))}
              </ContextMenu.SubContent>
            </ContextMenu.Sub>
            <ContextMenu.Item onSelect={onNewView}>New view</ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu>
      </span>
    </span>
  );
}

function SideViewMenuItem({
  tab,
  current,
  onSelect,
}: {
  tab: EditorPaneContent;
  current: boolean;
  onSelect: (viewId: string) => void;
}) {
  const presentation = useSideViewPresentation(tab);
  return (
    <ContextMenu.Item
      icon={<SideViewIcon presentation={presentation} />}
      // The mark is decorative; the view on screen is also the one the split
      // tab itself names.
      shortcut={current ? <Check size={12} strokeWidth={2} /> : undefined}
      onSelect={() => onSelect(tab.adapter.descriptor.viewId)}
    >
      {presentation.title}
    </ContextMenu.Item>
  );
}

function SideViewCloseItem({
  tab,
  onClose,
}: {
  tab: EditorPaneContent;
  onClose: (viewId: string) => void;
}) {
  const presentation = useSideViewPresentation(tab);
  return (
    <ContextMenu.Item
      icon={<SideViewIcon presentation={presentation} />}
      onSelect={() => onClose(tab.adapter.descriptor.viewId)}
    >
      {presentation.title}
    </ContextMenu.Item>
  );
}
