import {
  useCallback,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Command, MoreHorizontal, X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { EditorPaneContent } from '@/features/editor/core/workspace/EditorSpaceContext';
import { APP_SHELL_FOREGROUND_Z_INDEX } from '@/shared/app-shell/metrics';
import { ConnectedPageTabSurface } from './ConnectedPageTabSurface';
import { PageTabLabel } from './PageTabLabel';
import { usePageTabWorkSurfaceCandidate } from './PageTabWorkSurfaceBridge';
import {
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

const TRAILING_CONTROL_CLASS_NAME =
  'page-tab-trailing-control shrink-0 items-center justify-center';

export interface PageTabMenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
}

interface PageTabProps {
  id: string;
  name: string;
  /** Active views in panel order for a Space with an automatic title. */
  spaceViews?: readonly EditorPaneContent[];
  /** A split's two views, in screen order, drawn as one two-part chip. */
  segments?: readonly [string, string];
  /** Present only while this tab has active agent work. */
  workIndicator?: ReactNode;
  shortcut?: { number: number; showHint: boolean };
  active: boolean;
  copyDetached: boolean;
  workSurfaceCandidate: boolean;
  draggable: boolean;
  editing: boolean;
  /**
   * Closes the TAB — the page stays in the document, reachable from the pages
   * list.
   */
  onClose?: () => void;
  /**
   * What a ⋯ control beside the title offers. A tab with a menu has no close
   * control: a page's tab stays in the strip, and is renamed or deleted from
   * here instead.
   */
  menu?: readonly PageTabMenuItem[];
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
}

export function PageTab({
  id,
  name: fallbackName,
  spaceViews,
  segments,
  workIndicator,
  shortcut,
  active,
  copyDetached,
  workSurfaceCandidate,
  draggable,
  editing,
  onClose,
  menu,
  onActivate,
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
  const subscribeToTitles = useCallback(
    (changed: () => void) => {
      const subscriptions = spaceViews?.map(({ adapter }) =>
        adapter.subscribeMetadata?.(changed),
      );
      return () => subscriptions?.forEach((release) => release?.());
    },
    [spaceViews],
  );
  const name = useSyncExternalStore(
    subscribeToTitles,
    () =>
      spaceViews
        ?.map(
          ({ adapter, title }) =>
            adapter.getMetadata?.().title || title || 'View',
        )
        .join(' · ') || fallbackName,
  );
  const drag = useDraggable(id);
  const ref = draggable ? drag.ref : undefined;
  const tabRef = useCallback(
    (element: HTMLButtonElement | null) => {
      ref?.(element);
      if (active)
        element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return () => ref?.(null);
    },
    [ref, active],
  );
  const isDragging = drag.isDragging;
  const showActive = active && !copyDetached;
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(
      workSurfaceCandidate && !isDragging && !copyDetached,
    );
  const wrapperStyle = connected
    ? ({ '--page-tab-connected-bg': canvasColor } as CSSProperties)
    : undefined;
  // Not while renaming: the field wants the whole tab, and a close control
  // beside a half-typed name is an easy mis-click.
  const shortcutHint = !!shortcut?.showHint && !editing;
  const [menuOpen, setMenuOpen] = useState(false);
  const hasMenu = menu !== undefined && menu.length > 0;
  const closable =
    (hasMenu || onClose !== undefined) && !editing && !shortcutHint;

  const nameInput = editing ? (
    <PageTabNameInput
      name={name}
      connected={connected}
      onRename={onRename}
      onFinish={onEditComplete}
    />
  ) : null;
  const workIndicatorSlot =
    shortcutHint && shortcut ? (
      <span
        aria-hidden='true'
        className={cn(
          TRAILING_CONTROL_CLASS_NAME,
          // The same gray as the ⋯ and × this badge stands in for.
          'flex overflow-hidden text-[10px] font-medium leading-none text-[var(--page-tab-resource-icon)]',
        )}
      >
        <span className='flex items-center gap-px'>
          <Command size={10} className='shrink-0' />
          <span>{shortcut.number}</span>
        </span>
      </span>
    ) : workIndicator && !editing ? (
      <span
        className={cn(TRAILING_CONTROL_CLASS_NAME, 'page-tab-work-indicator')}
      >
        {workIndicator}
      </span>
    ) : null;
  const closeLabel = `Close ${name}`;
  const closeButton = !closable ? null : hasMenu ? (
    <PageTabMenu
      name={name}
      items={menu}
      open={menuOpen}
      onOpenChange={setMenuOpen}
    />
  ) : (
    <Tooltip label={closeLabel}>
      <button
        type='button'
        data-active={showActive}
        onClick={(event) => {
          event.stopPropagation();
          onClose?.();
        }}
        className={cn(
          TRAILING_CONTROL_CLASS_NAME,
          'page-tab-close pointer-events-auto z-30 rounded-md text-[var(--page-tab-resource-icon)] transition-[color,background-color]',
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <X aria-hidden='true' size={10} viewBox='6 6 12 12' strokeWidth={1.5} />
      </button>
    </Tooltip>
  );
  const content = !editing ? (
    <span
      data-page-tab-content=''
      className={cn(
        'pointer-events-none absolute inset-0 z-20 flex min-w-0 items-center gap-0.5 px-3.5 [--overflow-fade-width:12px] text-label font-[420] leading-[1.25]',
        showActive
          ? 'text-foreground'
          : 'text-app-label-muted group-hover:text-foreground',
      )}
    >
      <span aria-hidden='true' className='contents'>
        {segments ? (
          <SplitSegments segments={segments} />
        ) : (
          <PageTabLabel>{name}</PageTabLabel>
        )}
      </span>
      {workIndicatorSlot}
      {closeButton}
    </span>
  ) : null;
  const tabButtonProps = {
    ref: tabRef,
    type: 'button',
    role: 'tab',
    'data-page-tab-id': id,
    // Whether this tab merges into the work surface below it, or falls
    // back to a free-standing capsule. Published as STATE because it is a
    // decision — the surface has to be there, and adjacent — and the look
    // that follows from it is free to change without anything having to
    // rediscover the decision from a class name.
    'data-connected': connected,
    'aria-selected': active,
    'aria-keyshortcuts': shortcut ? 'Meta+' + shortcut.number : undefined,
    'aria-label': name,
    onPointerDown: draggable
      ? (event: PointerEvent<HTMLButtonElement>) => {
          if (event.button === 0)
            event.currentTarget.setPointerCapture?.(event.pointerId);
        }
      : undefined,
    onClick: onActivate,
    onDoubleClick: onStartRename,
    // A middle click closes a tab that can be closed — a space, as its × does.
    // Its press is kept from the browser so it starts no autoscroll.
    onMouseDown: onClose
      ? (event: MouseEvent<HTMLButtonElement>) => {
          if (event.button === 1) event.preventDefault();
        }
      : undefined,
    onAuxClick: onClose
      ? (event: MouseEvent<HTMLButtonElement>) => {
          if (event.button !== 1) return;
          event.preventDefault();
          onClose();
        }
      : undefined,
  } as const;

  return (
    <span
      ref={candidateRef}
      data-working={!!workIndicator}
      data-idle-menu={hasMenu && showActive}
      data-has-control={closable}
      data-menu-open={menuOpen}
      className={cn(
        'page-tab group relative flex h-full w-full min-w-0 items-center',
        connected && 'z-10',
        menuOpen && 'page-tab-menu-open',
      )}
      style={wrapperStyle}
    >
      {connected ? <ConnectedPageTabSurface /> : null}
      {nameInput ?? (
        <Tooltip text={name}>
          <button
            {...tabButtonProps}
            className={cn(
              'flex w-full min-w-0 items-center text-left text-label font-[420] leading-[1.25] transition-[border-color,color,background-color,box-shadow,opacity]',
              connected
                ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
                : showActive
                  ? [
                      'border border-[var(--page-tab-active-edge)]',
                      'h-full',
                      PAGE_TAB_RADIUS_CLASS_NAME,
                      PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                    ]
                  : [
                      'text-app-label-muted group-hover:text-foreground',
                      'h-full',
                      PAGE_TAB_RADIUS_CLASS_NAME,
                    ],
              PAGE_STRIP_FOCUS_RING_CLASS_NAME,
            )}
          />
        </Tooltip>
      )}
      {content}
    </span>
  );
}

function PageTabMenu({
  name,
  items,
  open,
  onOpenChange,
}: {
  name: string;
  items: readonly PageTabMenuItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <Tooltip text={open ? '' : 'Options'}>
        <button
          ref={setTrigger}
          type='button'
          aria-label={`${name} options`}
          aria-haspopup='menu'
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(!open);
          }}
          className={cn(
            TRAILING_CONTROL_CLASS_NAME,
            'page-tab-close pointer-events-auto z-30 rounded-md text-[var(--page-tab-resource-icon)] transition-[color,background-color]',
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          )}
        >
          <MoreHorizontal aria-hidden='true' size={12} strokeWidth={1.75} />
        </button>
      </Tooltip>
      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => onOpenChange(false)}
          placement='bottom-start'
          gap={6}
          surface='bare'
          // The tab strip stacks above the shell's foreground (its tabs cover the tray's
          // shadow), so the menu goes above the strip rather than under its own tab.
          zIndex={APP_SHELL_FOREGROUND_Z_INDEX + 2}
        >
          <FloatingContainer
            role='menu'
            aria-label={`${name} options`}
            tone='inverted'
            className='w-[160px] p-1.5'
          >
            {items.map((item) => (
              <button
                key={item.label}
                type='button'
                role='menuitem'
                disabled={item.disabled}
                onClick={() => {
                  onOpenChange(false);
                  item.onSelect();
                }}
                className='flex h-8 w-full items-center rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30 disabled:cursor-not-allowed disabled:opacity-40'
              >
                {item.label}
              </button>
            ))}
          </FloatingContainer>
        </Popover>
      ) : null}
    </>
  );
}

function PageTabNameInput({
  name,
  connected,
  onRename,
  onFinish,
}: {
  name: string;
  connected: boolean;
  onRename: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onRename(next.trim()),
  });

  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <div
      className={cn(
        'w-full min-w-0 overflow-hidden',
        connected ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME : 'h-full',
        !connected && PAGE_TAB_RADIUS_CLASS_NAME,
        !connected && PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
      )}
    >
      <input
        ref={focusRef}
        type='text'
        name='page-name'
        aria-label='Page name'
        autoComplete='off'
        spellCheck={false}
        {...bindings}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        /* No focus ring. Every other page-strip control gets one because a
           keyboard user has no other sign it is the one that will act; a text
           field being edited has the caret and its own selection saying so,
           and a ring around the tab it lives in reads as a second border. */
        className={cn(
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-3.5 text-label font-[420] leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[12px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
        )}
      />
    </div>
  );
}

/**
 * Two views side by side, read as one title joined by a dot. Not a
 * line: lines in the strip are dividers between its lists.
 */
function SplitSegments({ segments }: { segments: readonly [string, string] }) {
  return (
    <span className='flex min-w-0 items-center gap-1.5'>
      <span className='truncate'>{segments[0]}</span>
      <span
        aria-hidden='true'
        className='size-[3.5px] shrink-0 rounded-full bg-current'
      />
      <span className='truncate'>{segments[1]}</span>
    </span>
  );
}
