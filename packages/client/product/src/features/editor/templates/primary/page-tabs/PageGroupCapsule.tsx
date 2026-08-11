import type { ReactNode } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { useSingleOrDoubleClick } from './useSingleOrDoubleClick';

interface PageGroupCapsuleProps {
  groupId: string;
  name: string;
  editing: boolean;
  dropActive?: boolean;
  insertBefore?: boolean;
  insertAfter?: boolean;
  ignoreClick?: () => boolean;
  onCollapse: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
  children: ReactNode;
}

export function PageGroupCapsule({
  groupId,
  name,
  editing,
  dropActive = false,
  insertBefore = false,
  insertAfter = false,
  ignoreClick,
  onCollapse,
  onStartRename,
  onRename,
  onEditComplete,
  children,
}: PageGroupCapsuleProps) {
  const { ref, isDragging } = useDraggable(groupId);
  const click = useSingleOrDoubleClick(onCollapse, onStartRename, ignoreClick);

  return (
    <div
      role='group'
      aria-label={name}
      id={`page-group-${groupId}`}
      data-page-group-id={groupId}
      className={cn(
        'relative flex h-[32px] shrink-0 items-center gap-0.5 rounded-[12px] bg-[var(--page-group-bg)] p-0.5',
        dropActive && 'ring-2 ring-[var(--page-strip-feedback)]',
        isDragging && 'opacity-40',
      )}
    >
      {insertBefore ? (
        <span
          aria-hidden='true'
          className='absolute -left-1 top-1 h-[20px] w-0.5 rounded-full bg-[var(--page-strip-feedback)]'
        />
      ) : null}
      {editing ? (
        <GroupNameInput
          name={name}
          onRename={onRename}
          onFinish={onEditComplete}
        />
      ) : (
        <button
          ref={ref}
          type='button'
          aria-label={`Collapse ${name}`}
          {...click}
          className='flex h-[28px] shrink-0 items-center rounded-[10px] px-2.5 text-label font-medium leading-[1.25] text-foreground-secondary transition-colors hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]'
        >
          <span className='max-w-[120px] truncate'>{name}</span>
        </button>
      )}
      {children}
      {insertAfter ? (
        <span
          aria-hidden='true'
          className='absolute -right-1 top-1 h-[20px] w-0.5 rounded-full bg-[var(--page-strip-feedback)]'
        />
      ) : null}
    </div>
  );
}

function GroupNameInput({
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
    <input
      autoFocus
      type='text'
      aria-label='Group name'
      {...bindings}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      className='h-[28px] w-[110px] shrink-0 appearance-none rounded-[10px] border-0 bg-transparent px-2.5 text-label font-medium leading-[1.25] text-foreground outline-none'
    />
  );
}
