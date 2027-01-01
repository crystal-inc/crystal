import {
  useCallback,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';
import { MoreHorizontal, X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { ContextMenu, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageTabLabel } from './PageTabLabel';
import {
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
  PAGE_TAB_SURFACE_CLASS_NAME,
  PAGE_TAB_TEXT_CLASS_NAME,
} from './styles';

const TRAILING_CONTROL_CLASS_NAME =
  'page-tab-trailing-control shrink-0 items-center justify-center';

interface PageTabMenuItem {
  readonly label: string;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
}

interface PageTabProps {
  id: string;
  name: string;
  /** Present only while this tab has active agent work. */
  workIndicator?: ReactNode;
  shortcut?: { number: number; showHint: boolean };
  active: boolean;
  copyDetached?: boolean;
  draggable?: boolean;
  editing?: boolean;
  /**
   * Closes the TAB: the page stays in the document, reachable from the pages
   * list.
   */
  onClose?: () => void;
  /**
   * What a ⋯ control beside the title offers. A tab with a menu has no close
   * control: a page's tab stays in the strip, and is renamed or deleted from
   * here instead.
   */
  menu?: readonly PageTabMenuItem[];
  onActivate?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** What the field of a rename is called. */
  renameLabel?: string;
  /** Present where the tab can be renamed in place. */
  onStartRename?: () => void;
  onRename?: (next: string) => void;
  onEditComplete?: () => void;
}

export function PageTab({
  id,
  name,
  workIndicator,
  shortcut,
  active,
  copyDetached = false,
  draggable = false,
  editing = false,
  onClose,
  menu,
  onActivate,
  renameLabel = 'Page name',
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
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
  const showActive = active && !copyDetached;
  // Not while renaming: the field wants the whole tab, and a close control
  // beside a half-typed name is an easy mis-click.
  const shortcutHint = !!shortcut?.showHint && !editing;
  const hasMenu = menu !== undefined && menu.length > 0;
  // Only the open tab has its control, and the room for it: the others are as
  // wide as their names, and offer the same from a right click.
  const hasControl = active && (hasMenu || onClose !== undefined);
  const closable = hasControl && !editing && !shortcutHint;

  const nameInput = editing ? (
    <PageTabNameInput
      label={renameLabel}
      name={name}
      onRename={onRename}
      onFinish={onEditComplete}
    />
  ) : null;
  const workIndicatorSlot =
    shortcutHint && shortcut ? (
      <span
        aria-hidden='true'
        // The number alone, which fits beside any name: its key is being held.
        // The same gray as the ⋯ and ×.
        className='page-tab-shortcut flex items-center justify-center text-[10px] font-medium leading-none text-[var(--page-tab-resource-icon)]'
      >
        {shortcut.number}
      </span>
    ) : workIndicator && !editing ? (
      <span
        className={cn(TRAILING_CONTROL_CLASS_NAME, 'page-tab-work-indicator')}
      >
        {workIndicator}
      </span>
    ) : null;
  const closeButton = !closable ? null : hasMenu ? (
    <PageTabMenu name={name} items={menu} />
  ) : (
    <Tooltip text='Close'>
      <button
        type='button'
        aria-label={`Close ${name}`}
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
        'page-tab-content pointer-events-none absolute inset-0 z-20 flex min-w-0 items-center [--overflow-fade-width:12px]',
        PAGE_TAB_TEXT_CLASS_NAME,
        showActive
          ? 'font-medium text-foreground'
          : 'text-app-label-muted group-hover:text-foreground',
      )}
    >
      <span aria-hidden='true' className='contents'>
        <PageTabLabel>{name}</PageTabLabel>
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
    // A middle click closes a tab that can be closed: a space, as its × does.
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
      data-working={!!workIndicator}
      data-idle-control={closable && showActive}
      data-has-control={closable}
      data-has-room={hasControl || !!workIndicator}
      data-wide={editing}
      className='page-tab group relative flex h-full min-w-0 items-center'
    >
      <span
        aria-hidden='true'
        className={cn(
          // Always as wide as the name is while its tab is open.
          'page-tab-sizer',
          PAGE_TAB_TEXT_CLASS_NAME,
          'font-medium',
        )}
      >
        {name}
      </span>
      {nameInput ?? (
        <Tooltip text={name}>
          <button
            {...tabButtonProps}
            className={cn(
              // No transition: the surface answers the click whole, in the one
              // paint before a large page takes the thread.
              'absolute inset-0',
              PAGE_TAB_RADIUS_CLASS_NAME,
              showActive && PAGE_TAB_SURFACE_CLASS_NAME,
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
}: {
  name: string;
  items: readonly PageTabMenuItem[];
}) {
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label={`${name} options`}
        tooltip='Options'
        className={cn(
          TRAILING_CONTROL_CLASS_NAME,
          'page-tab-close pointer-events-auto z-30 rounded-md text-[var(--page-tab-resource-icon)] transition-[color,background-color]',
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <MoreHorizontal aria-hidden='true' size={16} strokeWidth={1.5} />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        {items.map((item) => (
          <ContextMenu.Item
            key={item.label}
            disabled={item.disabled}
            onSelect={item.onSelect}
          >
            {item.label}
          </ContextMenu.Item>
        ))}
      </ContextMenu.Content>
    </ContextMenu>
  );
}

function PageTabNameInput({
  label,
  name,
  onRename,
  onFinish,
}: {
  label: string;
  name: string;
  onRename?: (next: string) => void;
  onFinish?: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onRename?.(next.trim()),
  });

  const focusRef = useDeferredAutoFocus<HTMLInputElement>();

  return (
    <div
      className={cn(
        'absolute inset-0 overflow-hidden',
        PAGE_TAB_RADIUS_CLASS_NAME,
        PAGE_TAB_SURFACE_CLASS_NAME,
      )}
    >
      <input
        ref={focusRef}
        type='text'
        name='page-name'
        aria-label={label}
        autoComplete='off'
        spellCheck={false}
        {...bindings}
        onBlur={() => {
          bindings.onBlur();
          onFinish?.();
        }}
        /* No focus ring. Every other page-strip control gets one because a
           keyboard user has no other sign it is the one that will act; a text
           field being edited has the caret and its own selection saying so,
           and a ring around the tab it lives in reads as a second border. */
        className={cn(
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-3 font-medium outline-none',
          PAGE_TAB_TEXT_CLASS_NAME,
        )}
      />
    </div>
  );
}
