import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import { usePageTabWorkSurfaceCandidate } from './PageTabWorkSurfaceBridge';
import {
  PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME,
  PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
  PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME,
  PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
  PAGE_TAB_HEIGHT_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

const TRAILING_CONTROL_CLASS_NAME =
  'absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center';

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
  const isDragging = isPage && draggable.isDragging;
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(workSurfaceCandidate && !isDragging);
  const wrapperStyle = connected
    ? ({ '--page-tab-connected-bg': canvasColor } as CSSProperties)
    : undefined;
  // Not while renaming: the field wants the whole tab, and a close control
  // beside a half-typed name is an easy mis-click.
  const closable = onClose !== undefined && !editing;

  const nameInput = editing ? (
    <PageTabNameInput
      name={name}
      connected={connected}
      onRename={onRename}
      onFinish={onEditComplete}
    />
  ) : null;
  const workIndicatorSlot = workIndicator && !editing ? (
    <span
      className={cn(
        TRAILING_CONTROL_CLASS_NAME,
        'page-tab-work-indicator pointer-events-none',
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
        // Centred on the WRAPPER, which is the one box both tab shapes
        // share a middle with: the connected tab runs 6..43 with 6px of
        // bottom padding and a plain one is 28px centred in the strip, so
        // both put their text on 21.5 — and so does this.
        // Hover only — the active tab does not keep it. `focus-visible`
        // stays because a keyboard user would otherwise tab onto a control
        // that is not on screen. In a split tab it answers to its own half's
        // hover, so pointing at the side view does not reveal it.
        'z-30 rounded-md text-foreground-secondary opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--page-tab-active-bg)] hover:text-foreground focus-visible:opacity-100 focus-visible:bg-[color-mix(in_srgb,var(--page-tab-active-bg)_88%,transparent)]',
        split
          ? 'group-hover/page:opacity-100 group-hover/page:bg-[color-mix(in_srgb,var(--page-tab-active-bg)_88%,transparent)]'
          : 'group-hover:opacity-100 group-hover:bg-[color-mix(in_srgb,var(--page-tab-active-bg)_88%,transparent)]',
        PAGE_STRIP_FOCUS_RING_CLASS_NAME,
      )}
    >
      <X aria-hidden='true' size={12} strokeWidth={2} />
    </button>
  ) : null;
  const tabButtonProps = {
    ref,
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
    title: name,
    onClick: onActivate,
    onContextMenu,
    onDoubleClick: onStartRename,
  } as const;

  if (split) {
    // One tab, two titles: the page on the left, the side pane's view on the
    // right. A free-standing split tab wears the capsule as a WHOLE, so the
    // surface sits on the wrapper and the halves only fill it; a connected
    // one has the bar's cutout behind it and paints nothing.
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
                PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
              ],
          isDragging && 'opacity-40',
        )}
        style={wrapperStyle}
      >
        {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
        <span className='group/page relative flex h-full min-w-0 flex-1 items-center'>
          {nameInput ?? (
            <button
              {...tabButtonProps}
              data-active-pane={split.mainActive}
              // The page has its own tab of the same name beside this one;
              // this half is the split's, and says so.
              aria-label={isPage ? undefined : `Split: ${name}`}
              className={cn(
                'flex w-full min-w-0 items-center text-left text-label font-[420] leading-[1.25] transition-[color,background-color]',
                closable || workIndicator ? 'pl-4 pr-7' : 'px-4',
                connected
                  ? PAGE_SPLIT_HALF_CONNECTED_CLASS_NAME
                  : [
                      PAGE_SPLIT_HALF_CAPSULE_CLASS_NAME,
                      'hover:bg-[var(--page-tab-hover-bg)]',
                    ],
                split.mainActive
                  ? PAGE_SPLIT_HALF_ACTIVE_CLASS_NAME
                  : PAGE_SPLIT_HALF_INACTIVE_CLASS_NAME,
                PAGE_STRIP_FOCUS_RING_CLASS_NAME,
              )}
            >
              <span className='min-w-0 flex-1 truncate'>{name}</span>
            </button>
          )}
          {workIndicatorSlot}
          {closeButton}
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
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
      {nameInput ?? (
        <button
          {...tabButtonProps}
          className={cn(
            'flex w-full min-w-0 items-center text-left text-label font-[420] leading-[1.25] transition-[border-color,color,background-color,box-shadow,opacity]',
            // The label stops short of the close control rather than sliding
            // under it, so a long name ellipsises where the X begins.
            closable || workIndicator ? 'pl-4 pr-7' : 'px-4',
            connected
              ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
              : active
                ? [
                    'border border-[var(--page-tab-active-edge)]',
                    PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                    PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                  ]
                : [
                    'text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
                    PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                  ],
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
            selected &&
              !active && [
                PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                'bg-[var(--page-tab-selected-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-selected-edge)] hover:bg-[var(--page-tab-selected-bg)]',
              ],
          )}
        >
          <span className='min-w-0 flex-1 truncate'>{name}</span>
        </button>
      )}
      {workIndicatorSlot}
      {closeButton}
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
        connected
          ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
          : PAGE_TAB_HEIGHT_CLASS_NAME,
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
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-4 text-label font-[420] leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[12px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
        )}
      />
    </div>
  );
}
