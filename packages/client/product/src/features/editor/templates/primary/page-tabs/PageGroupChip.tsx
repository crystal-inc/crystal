import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import {
  PAGE_GROUP_GEOMETRY_CLASS_NAME,
  PAGE_STRIP_DROP_RING_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
} from './styles';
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
        'relative flex max-w-[220px] shrink-0 items-center gap-1.5 bg-[var(--page-group-bg)] px-3 py-0.5 text-label font-medium leading-[1.25] transition-[color,background-color,box-shadow,opacity]',
        PAGE_GROUP_GEOMETRY_CLASS_NAME,
        PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        activePageName
          ? 'text-foreground'
          : 'text-foreground-secondary hover:text-foreground',
        dropActive && PAGE_STRIP_DROP_RING_CLASS_NAME,
        isDragging && 'opacity-40',
      )}
    >
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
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
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
    </button>
  );
}
