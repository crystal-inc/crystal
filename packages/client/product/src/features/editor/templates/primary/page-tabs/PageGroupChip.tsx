import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { useSingleOrDoubleClick } from './useSingleOrDoubleClick';

interface PageGroupChipProps {
  groupId: string;
  name: string;
  activePageName: string | null;
  dropActive?: boolean;
  insertBefore?: boolean;
  insertAfter?: boolean;
  ignoreClick?: () => boolean;
  onExpand: () => void;
  onStartRename: () => void;
}

export function PageGroupChip({
  groupId,
  name,
  activePageName,
  dropActive = false,
  insertBefore = false,
  insertAfter = false,
  ignoreClick,
  onExpand,
  onStartRename,
}: PageGroupChipProps) {
  const label = activePageName ? `${name} · ${activePageName}` : name;
  const { ref, isDragging } = useDraggable(groupId);
  const click = useSingleOrDoubleClick(onExpand, onStartRename, ignoreClick);

  return (
    <button
      ref={ref}
      type='button'
      aria-expanded={false}
      aria-label={label}
      title={label}
      data-page-group-id={groupId}
      {...click}
      className={cn(
        'relative flex h-[32px] max-w-[220px] shrink-0 items-center gap-1.5 rounded-[12px] bg-[var(--page-group-bg)] px-3 py-0.5 text-label font-medium leading-[1.25] transition-[color,background-color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]',
        activePageName
          ? 'text-foreground'
          : 'text-foreground-secondary hover:text-foreground',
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
      <span className='truncate'>{name}</span>
      {activePageName ? (
        <>
          <span
            aria-hidden='true'
            className='shrink-0 text-foreground-secondary'
          >
            ·
          </span>
          <span className='truncate text-foreground-secondary'>
            {activePageName}
          </span>
        </>
      ) : null}
      {insertAfter ? (
        <span
          aria-hidden='true'
          className='absolute -right-1 top-1 h-[20px] w-0.5 rounded-full bg-[var(--page-strip-feedback)]'
        />
      ) : null}
    </button>
  );
}
