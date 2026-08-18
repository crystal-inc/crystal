import type { CSSProperties, MouseEvent } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import { usePageTabWorkSurfaceCandidate } from './PageTabWorkSurfaceBridge';
import {
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
  PAGE_TAB_HEIGHT_CLASS_NAME,
  PAGE_TAB_MAX_WIDTH_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

interface PageTabProps {
  id: string;
  name: string;
  active: boolean;
  workSurfaceCandidate: boolean;
  selected: boolean;
  editing: boolean;
  insertBefore: boolean;
  insertAfter: boolean;
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
}

export function PageTab({
  id,
  name,
  active,
  workSurfaceCandidate,
  selected,
  editing,
  insertBefore,
  insertAfter,
  onActivate,
  onContextMenu,
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
  const { ref, isDragging } = useDraggable(id);
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(workSurfaceCandidate && !isDragging);
  const wrapperStyle = connected
    ? ({ '--page-tab-connected-bg': canvasColor } as CSSProperties)
    : undefined;

  return (
    <span
      ref={candidateRef}
      className={cn(
        'relative flex h-full shrink-0 items-center',
        connected && 'z-10',
        isDragging && 'opacity-40',
      )}
      style={wrapperStyle}
    >
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
      {connected ? <ConnectedPageTabShoulders /> : null}
      {editing ? (
        <PageTabNameInput
          name={name}
          connected={connected}
          onRename={onRename}
          onFinish={onEditComplete}
        />
      ) : (
        <button
          ref={ref}
          type='button'
          role='tab'
          data-page-tab-id={id}
          data-selected={selected}
          // Whether this tab merges into the work surface below it, or falls
          // back to a free-standing capsule. Published as STATE because it is a
          // decision — the surface has to be there, and adjacent — and the look
          // that follows from it is free to change without anything having to
          // rediscover the decision from a class name.
          data-connected={connected}
          aria-selected={active}
          title={name}
          onClick={onActivate}
          onContextMenu={onContextMenu}
          onDoubleClick={onStartRename}
          className={cn(
            'flex shrink-0 items-center justify-center px-3 text-label font-medium leading-[1.25] transition-[border-color,color,background-color,box-shadow,opacity]',
            PAGE_TAB_MAX_WIDTH_CLASS_NAME,
            connected
              ? ['min-w-[72px]', PAGE_TAB_CONNECTED_CENTER_CLASS_NAME]
              : active
                ? [
                    'min-w-[72px]',
                    'border border-[var(--page-tab-active-edge)]',
                    PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                    PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                  ]
                : [
                    'min-w-[52px] text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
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
          <span className='truncate'>{name}</span>
        </button>
      )}
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
    </span>
  );
}

function ConnectedPageTabShoulders() {
  return (
    <>
      <span
        aria-hidden='true'
        data-page-tab-shoulder='left'
        className='pointer-events-none absolute bottom-0 left-[-10px] z-20 h-[10px] w-[11px]'
        style={{
          backgroundImage:
            'radial-gradient(circle at top left, transparent 0 10px, var(--page-tab-connected-bg) 10px)',
        }}
      />
      <span
        aria-hidden='true'
        data-page-tab-shoulder='right'
        className='pointer-events-none absolute right-[-10px] bottom-0 z-20 h-[10px] w-[11px]'
        style={{
          backgroundImage:
            'radial-gradient(circle at top right, transparent 0 10px, var(--page-tab-connected-bg) 10px)',
        }}
      />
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

  return (
    <div
      className={cn(
        'min-w-[120px] shrink-0',
        PAGE_TAB_MAX_WIDTH_CLASS_NAME,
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
        className={cn(
          'h-full w-full appearance-none border-0 bg-transparent px-3 text-label font-medium leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[10px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      />
    </div>
  );
}
