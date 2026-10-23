import {
  useCallback,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useDeferredAutoFocus, useDraftEditor } from '@repo/ui-kit/hooks';
import { X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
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

interface PageTabProps {
  id: string;
  name: string;
  workIndicator?: ReactNode;
  shortcut?: { number: number; showHint: boolean };
  active: boolean;
  workSurfaceCandidate: boolean;
  editing: boolean;
  /**
   * Closes the TAB — the page stays in the document, reachable from the pages
   * list.
   */
  onClose?: () => void;
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
}

export function PageTab({
  id,
  name,
  workIndicator,
  shortcut,
  active,
  workSurfaceCandidate,
  editing,
  onClose,
  onActivate,
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
  const draggable = useDraggable(id);
  const ref = draggable.ref;
  const tabRef = useCallback(
    (element: HTMLButtonElement | null) => {
      ref?.(element);
      if (active)
        element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return () => ref?.(null);
    },
    [ref, active],
  );
  const isDragging = draggable.isDragging;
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
          'flex overflow-hidden text-[9px] font-medium leading-none text-foreground-secondary',
        )}
      >
        <span className='text-[11px]'>⌘</span>
        <span>{shortcut.number}</span>
      </span>
    ) : workIndicator && !editing ? (
      <span
        className={cn(
          TRAILING_CONTROL_CLASS_NAME,
          'page-tab-work-indicator flex empty:hidden',
          closable && 'group-hover:hidden group-focus-within:hidden',
        )}
      >
        {workIndicator}
      </span>
    ) : null;
  const closeButton = closable ? (
    <button
      type='button'
      aria-label={`Close ${name}`}
      title={`Close ${name}`}
      data-active={active}
      onClick={(event) => {
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        TRAILING_CONTROL_CLASS_NAME,
        // Display, rather than opacity, lets the label reclaim this space.
        // Focusing the tab reveals the control before keyboard navigation
        // reaches it, while pointer events keep it separate from activation.
        'page-tab-close pointer-events-auto z-30 hidden rounded-md text-[var(--page-tab-resource-icon)] transition-[color,background-color]',
        'group-hover:flex group-focus-within:flex',
        PAGE_STRIP_FOCUS_RING_CLASS_NAME,
      )}
    >
      <X aria-hidden='true' size={10} viewBox='6 6 12 12' strokeWidth={1.5} />
    </button>
  ) : null;
  // Keep the measured activation surface full-width. Its foreground is one
  // flex row: the label can shrink to zero, and only visible controls consume
  // space. Their widths never need to be measured or reserved in padding.
  const content = !editing ? (
    <span
      className={cn(
        'pointer-events-none absolute inset-0 z-20 flex min-w-0 items-center gap-0.5 px-2.5 [--editor-tab-label-fade-width:12px] text-label font-[420] leading-[1.25]',
        active
          ? 'text-foreground'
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
    title: name,
    onClick: onActivate,
    onDoubleClick: onStartRename,
  } as const;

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
                    'group-hover:bg-[var(--page-tab-hover-bg)]',
                    'h-full',
                    PAGE_TAB_RADIUS_CLASS_NAME,
                  ],
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          )}
        />
      )}
      {content}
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
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-2.5 text-label font-[420] leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[12px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
        )}
      />
    </div>
  );
}
