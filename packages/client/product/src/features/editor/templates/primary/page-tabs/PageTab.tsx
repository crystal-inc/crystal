import {
  useCallback,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import { ConnectedPageTabSurface } from './ConnectedPageTabSurface';
import { PageTabLabel } from './PageTabLabel';
import { usePageTabWorkSurfaceCandidate } from './PageTabWorkSurfaceBridge';
import {
  PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME,
  PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
  PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME,
  PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

const TRAILING_CONTROL_CLASS_NAME = 'shrink-0 items-center justify-center';

/**
 * The page tab as the left half of a SPLIT tab: the page shares the tab with
 * the side pane's view, rendered by the caller into `side`.
 */
export interface PageTabSplit {
  /** Renders the right half; told whether the tab is connected to the surface. */
  side: (connected: boolean) => ReactNode;
  /** Whether Main — this page's pane — is the one the keyboard acts on. */
  mainActive: boolean;
}

interface PageTabProps {
  id: string;
  name: string;
  workIndicator?: ReactNode;
  shortcut?: { number: number; showHint: boolean };
  active: boolean;
  workSurfaceCandidate: boolean;
  selected: boolean;
  editing: boolean;
  insertBefore: boolean;
  insertAfter: boolean;
  /**
   * Closes the TAB — the page stays in the document, reachable from the pages
   * list. Absent when this is the last tab on the strip.
   */
  onClose?: () => void;
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
  /** Present for the SPLIT tab: the page and the view beside it, as one tab. */
  split?: PageTabSplit;
  /**
   * Whether this tab IS a page in the strip — draggable, measured as a drop
   * anchor, addressed by page id. The split tab is not: it is a view of two
   * pages whose own tabs sit beside it.
   */
  isPage?: boolean;
  /** The close control's name; defaults to closing the named page tab. */
  closeLabel?: string;
}

export function PageTab({
  id,
  name,
  workIndicator,
  shortcut,
  active,
  workSurfaceCandidate,
  selected,
  editing,
  insertBefore,
  insertAfter,
  onClose,
  onActivate,
  onContextMenu,
  onStartRename,
  onRename,
  onEditComplete,
  split,
  isPage = true,
  closeLabel,
}: PageTabProps) {
  const draggable = useDraggable(id);
  const ref = isPage ? draggable.ref : undefined;
  const tabRef = useCallback(
    (element: HTMLButtonElement | null) => {
      ref?.(element);
      if (active)
        element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return () => ref?.(null);
    },
    [ref, active],
  );
  const isDragging = isPage && draggable.isDragging;
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(workSurfaceCandidate && !isDragging);
  const wrapperStyle = connected
    ? ({ '--page-tab-connected-bg': canvasColor } as CSSProperties)
    : undefined;
  // Not while renaming: the field wants the whole tab, and a close control
  // beside a half-typed name is an easy mis-click.
  const shortcutHint = !!shortcut?.showHint && !editing;
  const closable = onClose !== undefined && !editing && !shortcutHint;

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
          'flex size-5 overflow-hidden text-[9px] font-medium leading-none text-foreground-secondary',
        )}
      >
        <span className='text-[11px]'>⌘</span>
        <span>{shortcut.number}</span>
      </span>
    ) : workIndicator && !editing ? (
      <span
        className={cn(
          TRAILING_CONTROL_CLASS_NAME,
          'page-tab-work-indicator flex min-h-5 min-w-5 empty:hidden',
          closable &&
            (split
              ? 'group-hover/page:hidden group-focus-within/page:hidden'
              : 'group-hover:hidden group-focus-within:hidden'),
        )}
      >
        {workIndicator}
      </span>
    ) : null;
  const closeButton = closable ? (
    <button
      type='button'
      aria-label={closeLabel ?? `Close ${name}`}
      title={closeLabel ?? `Close ${name}`}
      onClick={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        TRAILING_CONTROL_CLASS_NAME,
        // Display, rather than opacity, lets the label reclaim this space.
        // Focusing the tab reveals the control before keyboard navigation
        // reaches it, while pointer events keep it separate from activation.
        'page-tab-close pointer-events-auto z-30 hidden size-5 rounded-md text-foreground-secondary transition-[color,background-color] hover:bg-[var(--page-tab-active-bg)] hover:text-foreground focus-visible:bg-[var(--page-tab-active-bg)]',
        split
          ? 'group-hover/page:flex group-focus-within/page:flex'
          : 'group-hover:flex group-focus-within:flex',
        PAGE_STRIP_FOCUS_RING_CLASS_NAME,
      )}
    >
      <X aria-hidden='true' size={12} strokeWidth={2} />
    </button>
  ) : null;
  // Keep the measured activation surface full-width. Its foreground is one
  // flex row: the label can shrink to zero, and only visible controls consume
  // space. Their widths never need to be measured or reserved in padding.
  const content = !editing ? (
    <span
      className={cn(
        'pointer-events-none absolute inset-0 z-20 flex min-w-0 items-center gap-0.5 px-2.5 [--editor-tab-label-fade-width:12px] text-label font-[420] leading-[1.25]',
        active || selected
          ? 'text-foreground'
          : split
            ? split.mainActive
              ? PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME
              : 'text-foreground-secondary group-hover/page:text-foreground'
            : 'text-foreground-secondary group-hover:text-foreground',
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
    'data-page-tab-id': isPage ? id : undefined,
    'data-selected': selected,
    // Whether this tab merges into the work surface below it, or falls
    // back to a free-standing capsule. Published as STATE because it is a
    // decision — the surface has to be there, and adjacent — and the look
    // that follows from it is free to change without anything having to
    // rediscover the decision from a class name.
    'data-connected': connected,
    'aria-selected': active,
    'aria-keyshortcuts': shortcut ? 'Meta+' + shortcut.number : undefined,
    'aria-label': name,
    title: name,
    onClick: onActivate,
    onContextMenu,
    onDoubleClick: onStartRename,
  } as const;

  if (split) {
    // One tab, two titles: the page on the left, the side pane's view on the
    // right. A free-standing split tab wears the capsule as a WHOLE, so the
    // surface sits on the wrapper and the halves only fill it; a connected
    // one paints its opaque silhouette above any workspace group outline.
    return (
      <span
        ref={candidateRef}
        data-split-tab=''
        className={cn(
          'relative flex h-full w-full min-w-0 items-center',
          connected
            ? 'z-10'
            : active && [
                'border border-[var(--page-tab-active-edge)]',
                PAGE_TAB_RADIUS_CLASS_NAME,
                PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
              ],
          isDragging && 'opacity-40',
        )}
        style={wrapperStyle}
      >
        {connected ? <ConnectedPageTabSurface /> : null}
        {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
        <span className='group/page relative flex h-full min-w-0 flex-1 items-center'>
          {nameInput ?? (
            <button
              {...tabButtonProps}
              data-active-pane={split.mainActive}
              // The page has its own tab of the same name beside this one;
              // this half is the split's, and says so.
              aria-label={isPage ? name : `Split: ${name}`}
              className={cn(
                'flex w-full min-w-0 items-center text-left text-label font-[420] leading-[1.25] transition-[color,background-color]',
                connected
                  ? PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME
                  : [
                      PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
                      !active &&
                        'group-hover/page:bg-[var(--page-tab-hover-bg)]',
                    ],
                split.mainActive
                  ? PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME
                  : PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
                PAGE_STRIP_FOCUS_RING_CLASS_NAME,
              )}
            />
          )}
          {content}
        </span>
        <span
          aria-hidden='true'
          className='h-3.5 w-px shrink-0 bg-[var(--page-tab-active-edge)]'
        />
        {split.side(connected)}
        {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
      </span>
    );
  }

  return (
    <span
      ref={candidateRef}
      className={cn(
        'group relative flex h-full w-full min-w-0 items-center',
        connected && 'z-10',
        isDragging && 'opacity-40',
      )}
      style={wrapperStyle}
    >
      {connected ? <ConnectedPageTabSurface /> : null}
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
      {nameInput ?? (
        <button
          {...tabButtonProps}
          className={cn(
            'flex w-full min-w-0 items-center text-left text-label font-[420] leading-[1.25] transition-[border-color,color,background-color,box-shadow,opacity]',
            connected
              ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
              : active
                ? [
                    'border border-[var(--page-tab-active-edge)]',
                    'h-full',
                    PAGE_TAB_RADIUS_CLASS_NAME,
                    PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                  ]
                : [
                    'text-foreground-secondary group-hover:text-foreground',
                    !selected && 'group-hover:bg-[var(--page-tab-hover-bg)]',
                    'h-full',
                    PAGE_TAB_RADIUS_CLASS_NAME,
                  ],
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
            selected &&
              !active && [
                PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                'bg-[var(--page-tab-selected-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-selected-edge)]',
              ],
          )}
        />
      )}
      {content}
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
    </span>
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
        autoFocus
        type='text'
        name='page-name'
        aria-label='Page name'
        autoComplete='off'
        spellCheck={false}
        {...bindings}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        /* No focus ring. Every other page-strip control gets one because a
           keyboard user has no other sign it is the one that will act; a text
           field being edited has the caret and its own selection saying so,
           and a ring around the tab it lives in reads as a second border. */
        className={cn(
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-2.5 text-label font-[420] leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[12px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
        )}
      />
    </div>
  );
}
