import type { ReactNode } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import {
  PAGE_GROUP_GEOMETRY_CLASS_NAME,
  PAGE_STRIP_DROP_RING_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
} from './styles';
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
        /* Shrinkable, so the tabs INSIDE a group narrow with the strip the
           same way loose ones do. A `shrink-0` capsule would hold its group at
           full width and make every tab outside it absorb the whole squeeze. */
        'relative flex min-w-0 items-center gap-0.5 bg-[var(--page-group-bg)] p-0.5',
        PAGE_GROUP_GEOMETRY_CLASS_NAME,
        dropActive && PAGE_STRIP_DROP_RING_CLASS_NAME,
        isDragging && 'opacity-40',
      )}
    >
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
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
          aria-expanded={true}
          {...click}
          className={cn(
            'flex shrink-0 items-center px-2.5 text-label font-medium leading-[1.25] text-foreground-secondary transition-colors hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
            PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          )}
        >
          <span className='max-w-[120px] truncate'>{name}</span>
        </button>
      )}
      {children}
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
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
      name='page-group-name'
      aria-label='Group name'
      autoComplete='off'
      spellCheck={false}
      {...bindings}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => {
        bindings.onBlur();
        onFinish();
      }}
      /* No focus ring, for the reason the page-tab rename input has none. */
      className={cn(
        'w-[110px] shrink-0 appearance-none border-0 bg-transparent px-2.5 text-label font-medium leading-[1.25] text-foreground outline-none',
        PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
      )}
    />
  );
}
