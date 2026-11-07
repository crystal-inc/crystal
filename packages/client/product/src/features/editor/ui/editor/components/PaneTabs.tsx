import { useSyncExternalStore, type ReactNode, type RefCallback } from 'react';
import { File, Globe, X } from '@repo/ui-kit/icons';
import { PANEL_SPACE_TAB_HEIGHT } from '@/features/editor/core/editor-space/panelSpacePanes';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';

export function usePaneTabBackground() {
  const { theme } = useTheme();
  return resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme);
}

export const paneTabLabelClassName =
  'flex h-full min-w-0 items-center gap-1.5 rounded-[7px] px-2 text-label font-medium';
export const paneTabCloseClassName =
  'mr-0.5 flex size-5 shrink-0 items-center justify-center rounded-[4px] text-app-label-muted';
export const paneTabShellClassName = (active: boolean) =>
  `flex h-7 max-w-48 shrink-0 items-center rounded-[7px] pr-0.5 ${active ? 'text-foreground shadow-xs' : 'text-app-label-muted hover:bg-app-control-hover'}`;

export function PaneTabLabel({
  browser,
  title,
}: {
  browser?: boolean;
  title: string;
}) {
  const Icon = browser ? Globe : File;
  return (
    <>
      <Icon size={14} className='shrink-0' aria-hidden='true' />
      <span className='truncate'>{title}</span>
    </>
  );
}

const noMetadata = () => () => {};
export const paneTabActionClassName =
  'flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[6px] px-1.5 text-app-label-muted hover:bg-app-control-hover hover:text-foreground';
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
  actions,
  children,
}: {
  label: string;
  space?: boolean;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-panel-space-tab-strip={space ? '' : undefined}
      className='flex shrink-0 items-center gap-1 px-0.5'
      style={{ height: PANEL_SPACE_TAB_HEIGHT }}
    >
      <div
        ref={observeTabStrip}
        role='tablist'
        aria-label={label}
        className='min-w-0 overflow-x-auto [scrollbar-width:none]'
        style={{ maskImage: TAB_STRIP_MASK, WebkitMaskImage: TAB_STRIP_MASK }}
        onScroll={(event) => updateTabStripFade(event.currentTarget)}
      >
        <div className='flex w-max items-center gap-0.5'>{children}</div>
      </div>
      {actions}
    </div>
  );
}

export function PaneTab({
  id,
  tab,
  label,
  panelId,
  active,
  dragRef,
  onSelect,
  onClose,
}: {
  id: string;
  tab?: EditorPaneContent;
  label?: string;
  panelId: string;
  active: boolean;
  dragRef?: RefCallback<HTMLButtonElement>;
  onSelect(): void;
  onClose?(): void;
}) {
  const background = usePaneTabBackground();
  const title = useSyncExternalStore(
    tab?.adapter.subscribeMetadata ?? noMetadata,
    () => tab?.adapter.getMetadata?.().title || tab?.title || label || 'View',
  );
  return (
    <div
      data-panel-space-tab={dragRef ? id : undefined}
      className={`${paneTabShellClassName(active)}
      data-[panel-space-tab-parked]:invisible data-[space-tab-aloft]:opacity-0`}
      style={{ backgroundColor: active ? background : undefined }}
    >
      <button
        id={id}
        type='button'
        role='tab'
        aria-controls={panelId}
        aria-selected={active}
        ref={dragRef}
        onPointerDown={
          dragRef
            ? (event) => {
                if (event.button === 0)
                  event.currentTarget.setPointerCapture?.(event.pointerId);
              }
            : undefined
        }
        title={title}
        onClick={onSelect}
        className={`${paneTabLabelClassName} ${dragRef ? 'cursor-default touch-none select-none' : ''}`}
      >
        <PaneTabLabel
          browser={tab?.adapter.descriptor.resource.kind === 'browser'}
          title={title}
        />
      </button>
      {onClose ? (
        <button
          type='button'
          aria-label={`Close ${title}`}
          title={`Close ${title}`}
          className={`${paneTabCloseClassName} hover:bg-app-control-hover hover:text-foreground`}
          onClick={onClose}
        >
          <X size={13} aria-hidden='true' />
        </button>
      ) : null}
    </div>
  );
}
