import { ContextMenu, Tooltip, TooltipSizeProvider } from '@repo/ui-kit/overlays';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { Plus, X } from '@repo/ui-kit/icons';
import { PANEL_SPACE_TAB_HEIGHT } from '@/features/editor/core/editor-space/panelSpacePanes';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { CONTROL_ROW_INSET } from '@/shared/app-shell/metrics';
import {
  TabOptionsMenu,
  type TabMenuItem,
  type TabOption,
} from './TabOptionsMenu';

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
  space,
  tabs,
  add,
  actions,
}: {
  label: string;
  space?: boolean;
  tabs: readonly PaneTabItem[];
  add?: { label: string; onClick(): void };
  actions?: ReactNode;
}) {
  return (
    <TooltipSizeProvider size='compact'>
      <div
        data-panel-space-tab-strip={space ? '' : undefined}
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
            {space ? (
              <span
                data-panel-space-tab-slot
                aria-hidden='true'
                hidden
                className='invisible h-[22px] max-w-44 shrink-0 truncate px-[26px] text-label font-[420]'
              />
            ) : null}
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
  split?: { left?: () => void; right?: () => void };
  pip?: { open?: () => void };
  close?: () => void;
}

interface PaneTabItem {
  id: string;
  tab?: EditorPaneContent;
  label?: string;
  panelId: string;
  active: boolean;
  draggable?: boolean;
  menu?: PaneTabMenuActions;
  onSelect(): void;
  onClose?(): void;
}

function paneTabMenuItems(
  menu: PaneTabMenuActions | undefined,
  onClose: (() => void) | undefined,
): TabMenuItem[] {
  const items: TabMenuItem[] = [];
  const option = (label: string, onSelect?: () => void): TabOption => ({
    label,
    disabled: !onSelect,
    onSelect: onSelect ?? noAction,
  });
  if (menu?.split)
    items.push({
      label: 'Open in split',
      disabled: !menu.split.left && !menu.split.right,
      items: [
        option('Left', menu.split.left),
        option('Right', menu.split.right),
      ],
    });
  if (menu?.pip) items.push(option('Open in PiP', menu.pip.open));
  const close = menu?.close ?? onClose;
  if (close) items.push(option('Close tab', close));
  return items;
}

function ContextOption({ item }: { item: TabOption }) {
  return (
    <ContextMenu.Item onSelect={item.onSelect} disabled={item.disabled}>
      {item.label}
    </ContextMenu.Item>
  );
}

function PaneTab({
  id,
  tab,
  label,
  panelId,
  active,
  draggable = true,
  menu,
  onSelect,
  onClose,
}: PaneTabItem) {
  const { ref } = useDraggable(id);
  const [menuOpen, setMenuOpen] = useState(false);
  const items = paneTabMenuItems(menu, onClose);
  const title = useSyncExternalStore(
    tab?.adapter.subscribeMetadata ?? noMetadata,
    () => tab?.adapter.getMetadata?.().title || tab?.title || label || 'View',
  );
  const actionClassName = `${paneTabCloseClassName} hover:bg-app-control-hover hover:text-foreground`;
  return (
    <ContextMenu>
      <ContextMenu.Trigger
        data-panel-space-tab={id}
        onContextMenu={() => setMenuOpen(false)}
        className={`${paneTabShellClassName(active)}
        data-[panel-space-tab-parked]:invisible data-[space-tab-aloft]:opacity-0`}
      >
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
      </ContextMenu.Trigger>
      <ContextMenu.Content>
        {items.map((item) =>
          'items' in item ? (
            <ContextMenu.Sub key={item.label}>
              <ContextMenu.SubTrigger disabled={item.disabled}>
                {item.label}
              </ContextMenu.SubTrigger>
              <ContextMenu.SubContent>
                {item.items.map((option) => (
                  <ContextOption key={option.label} item={option} />
                ))}
              </ContextMenu.SubContent>
            </ContextMenu.Sub>
          ) : (
            <ContextOption key={item.label} item={item} />
          ),
        )}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
