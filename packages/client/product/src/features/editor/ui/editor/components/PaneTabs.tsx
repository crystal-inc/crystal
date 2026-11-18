import {
  ContextMenu,
  Tooltip,
  TooltipSizeProvider,
} from '@repo/ui-kit/overlays';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { Plus, X } from '@repo/ui-kit/icons';
import { PANEL_SPACE_TAB_HEIGHT } from '@/features/editor/core/editor-space/panelSpacePanes';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { CONTROL_ROW_INSET } from '@/shared/app-shell/metrics';
import { TabOptionsMenu, type TabOption } from './TabOptionsMenu';

import {
  SpaceTabLabel as PaneTabLabel,
  spaceTabLabelClassName as paneTabLabelClassName,
  spaceTabCloseClassName as paneTabCloseClassName,
  spaceTabShellClassName as paneTabShellClassName,
} from './spaceTabStyles';

const noAction = () => {};
const noMetadata = () => () => {};
export const paneTabActionClassName =
  'flex h-[22px] shrink-0 items-center justify-center gap-1.5 rounded-[7px] px-1.5 text-app-label-muted hover:bg-app-control-hover hover:text-foreground';
const TAB_STRIP_FADE_RIGHT = '--tab-strip-fade-right';
const TAB_STRIP_MASK = edgeFadeMask(
  'to right',
  '0px',
  `var(${TAB_STRIP_FADE_RIGHT}, 0px)`,
);

function updateTabStripFade(strip: HTMLDivElement) {
  const clipped = strip.scrollWidth - strip.clientWidth - strip.scrollLeft;
  const fade = Math.min(16, strip.clientWidth / 2, Math.max(0, clipped));
  strip.style.setProperty(TAB_STRIP_FADE_RIGHT, `${fade}px`);
}

function observeTabStrip(strip: HTMLDivElement | null) {
  const row = strip?.firstElementChild;
  if (!strip || !row) return;
  const observer = new ResizeObserver(() => updateTabStripFade(strip));
  observer.observe(strip);
  observer.observe(row);
  return () => observer.disconnect();
}

export function PaneTabs({
  label,
  kind,
  tabs,
  add,
  actions,
}: {
  label: string;
  kind: 'space' | 'code';
  tabs: readonly PaneTabItem[];
  add?: { label: string; onClick(): void };
  actions?: ReactNode;
}) {
  return (
    <TooltipSizeProvider size='compact'>
      <div
        data-panel-space-tab-strip={kind === 'space' ? '' : undefined}
        data-code-preview-strip={kind === 'code' ? '' : undefined}
        className='flex shrink-0 items-center gap-1 px-0.5'
        style={{
          height: PANEL_SPACE_TAB_HEIGHT,
          paddingBottom: CONTROL_ROW_INSET,
        }}
      >
        <div
          ref={observeTabStrip}
          role='tablist'
          aria-label={label}
          className='-m-2 min-w-0 overflow-x-auto [scrollbar-width:none]'
          style={{ maskImage: TAB_STRIP_MASK, WebkitMaskImage: TAB_STRIP_MASK }}
          onScroll={(event) => updateTabStripFade(event.currentTarget)}
        >
          <div className='flex w-max items-center gap-0.5 p-2'>
            {tabs.map((tab) => (
              <PaneTab key={tab.id} {...tab} />
            ))}
            <span
              data-panel-space-tab-slot
              aria-hidden='true'
              hidden
              className='invisible h-[22px] max-w-44 shrink-0 truncate px-[26px] text-label font-[420]'
            />
          </div>
        </div>
        {add ? <PaneTabAddButton {...add} /> : null}
        {actions}
      </div>
    </TooltipSizeProvider>
  );
}

function PaneTabAddButton({
  label,
  onClick,
}: {
  label: string;
  onClick(): void;
}) {
  return (
    <Tooltip label={label}>
      <button
        type='button'
        aria-label={label}
        className={paneTabActionClassName}
        onClick={onClick}
      >
        <Plus size={13} aria-hidden='true' />
      </button>
    </Tooltip>
  );
}

interface PaneTabMenuActions {
  pip?: { open?: () => void };
  close?: () => void;
}

interface PaneTabItem {
  id: string;
  tab?: EditorPaneContent;
  label?: string;
  sourceTabId?: string;
  panelId: string;
  active: boolean;
  draggable?: boolean;
  menu?: PaneTabMenuActions;
  onSelect(): void;
  onClose?(): void;
}

function paneTabMenuItems(menu: PaneTabMenuActions): TabOption[] {
  const items: TabOption[] = [];
  if (menu.pip)
    items.push({
      label: 'Open in PiP',
      disabled: !menu.pip.open,
      onSelect: menu.pip.open ?? noAction,
    });
  if (menu.close) items.push({ label: 'Close tab', onSelect: menu.close });
  return items;
}

function PaneTab({
  id,
  tab,
  label,
  sourceTabId,
  panelId,
  active,
  draggable = true,
  menu,
  onSelect,
  onClose,
}: PaneTabItem) {
  const { ref } = useDraggable(id);
  const [menuOpen, setMenuOpen] = useState(false);
  const items = menu ? paneTabMenuItems(menu) : [];
  const title = useSyncExternalStore(
    tab?.adapter.subscribeMetadata ?? noMetadata,
    () => tab?.adapter.getMetadata?.().title || tab?.title || label || 'View',
  );
  const actionClassName = `${paneTabCloseClassName} hover:bg-app-control-hover hover:text-foreground`;
  const shell = {
    'data-panel-space-tab': id,
    'data-pane-tab-source-id': sourceTabId,
    className: `${paneTabShellClassName(active)}
        data-[panel-space-tab-parked]:invisible data-[space-tab-aloft]:opacity-0`,
  };
  const content = (
    <>
      <Tooltip text={title}>
        <button
          id={id}
          type='button'
          role='tab'
          aria-controls={panelId}
          aria-selected={active}
          ref={draggable ? ref : undefined}
          onPointerDown={(event) => {
            if (draggable && event.button === 0)
              event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onClick={onSelect}
          className={`${paneTabLabelClassName} cursor-default touch-none select-none`}
        >
          <PaneTabLabel
            browser={tab?.adapter.descriptor.resource.kind === 'browser'}
            title={title}
          />
        </button>
      </Tooltip>
      {onClose ? (
        <Tooltip label={`Close ${title}`}>
          <button
            type='button'
            aria-label={`Close ${title}`}
            className={actionClassName}
            onClick={onClose}
          >
            <X
              aria-hidden='true'
              size={8}
              viewBox='6 6 12 12'
              strokeWidth={1.5}
            />
          </button>
        </Tooltip>
      ) : menu ? (
        <TabOptionsMenu
          name={title}
          items={items}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          triggerClassName={actionClassName}
          zIndex={62}
        />
      ) : null}
    </>
  );
  if (!menu) return <div {...shell}>{content}</div>;
  return (
    <ContextMenu>
      <ContextMenu.Trigger {...shell} onContextMenu={() => setMenuOpen(false)}>
        {content}
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        {items.map((item) => (
          <ContextMenu.Item
            key={item.label}
            onSelect={item.onSelect}
            disabled={item.disabled}
          >
            {item.label}
          </ContextMenu.Item>
        ))}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
