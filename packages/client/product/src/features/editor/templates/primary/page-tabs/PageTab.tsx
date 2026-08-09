import type { MouseEvent } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';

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
      {insertBefore ? (
        <span
          aria-hidden='true'
          className='absolute -left-1 top-1 h-[20px] w-0.5 rounded-full bg-primary'
        />
      ) : null}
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
          'flex h-[28px] max-w-[168px] shrink-0 items-center justify-center rounded-[10px] px-3 text-label font-medium leading-[1.25] transition-[color,background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
          active
            ? 'min-w-[72px] bg-[var(--page-tab-active-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge),0_1px_2px_var(--page-tab-active-shadow)]'
            : 'min-w-[52px] text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
          selected &&
            !active &&
            'bg-[var(--page-tab-selected-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-selected-edge)] hover:bg-[var(--page-tab-selected-bg)]',
          isDragging && 'opacity-40',
        )}
      >
        <span className='truncate'>{name}</span>
      </button>
      {insertAfter ? (
        <span
          aria-hidden='true'
          className='absolute -right-1 top-1 h-[20px] w-0.5 rounded-full bg-primary'
        />
      ) : null}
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
    <div className='h-[28px] min-w-[120px] max-w-[168px] shrink-0'>
      <input
        autoFocus
        type='text'
        aria-label='Page name'
        {...bindings}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        className='h-full w-full appearance-none rounded-[10px] border-0 bg-[var(--page-tab-active-bg)] px-3 text-label font-medium leading-[1.25] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-active-edge),0_1px_2px_var(--page-tab-active-shadow)] outline-none'
      />
    </div>
  );
}
