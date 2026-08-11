import type { MouseEvent } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import {
  PAGE_TAB_ACTIVE_SURFACE_CLASS_NAME,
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

  if (editing) {
    return (
      <PageTabNameInput
        name={name}
        onRename={onRename}
        onFinish={onEditComplete}
      />
    );
  }

  return (
    <span className='relative flex shrink-0 items-center'>
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
      <button
        ref={ref}
        type='button'
        role='tab'
        data-page-tab-id={id}
        data-selected={selected}
        aria-selected={active}
        title={name}
        onClick={onActivate}
        onContextMenu={onContextMenu}
        onDoubleClick={onStartRename}
        className={cn(
          'flex shrink-0 items-center justify-center px-3 text-label font-medium leading-[1.25] transition-[color,background-color,box-shadow,opacity]',
          PAGE_TAB_MAX_WIDTH_CLASS_NAME,
          PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          active
            ? cn('min-w-[72px]', PAGE_TAB_ACTIVE_SURFACE_CLASS_NAME)
            : 'min-w-[52px] text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
          selected &&
            !active &&
            'bg-[var(--page-tab-selected-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-selected-edge)] hover:bg-[var(--page-tab-selected-bg)]',
          isDragging && 'opacity-40',
        )}
      >
        <span className='truncate'>{name}</span>
      </button>
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
    </span>
  );
}

function PageTabNameInput({
  name,
  onRename,
  onFinish,
}: {
  name: string;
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
        PAGE_TAB_HEIGHT_CLASS_NAME,
        PAGE_TAB_MAX_WIDTH_CLASS_NAME,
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
          'h-full w-full appearance-none border-0 px-3 text-label font-medium leading-[1.25] outline-none',
          PAGE_TAB_RADIUS_CLASS_NAME,
          PAGE_TAB_ACTIVE_SURFACE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      />
    </div>
  );
}
