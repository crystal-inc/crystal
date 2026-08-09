import type { PageGroupColor } from '@repo/workspace';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { pageGroupColorVar } from './PageGroupCapsule';
import { useSingleOrDoubleClick } from './useSingleOrDoubleClick';

interface PageGroupChipProps {
  groupId: string;
  name: string;
  color: PageGroupColor;
  activePageName: string | null;
  dropActive?: boolean;
  ignoreClick?: () => boolean;
  onExpand: () => void;
  onStartRename: () => void;
}

export function PageGroupChip({
  groupId,
  name,
  color,
  activePageName,
  dropActive = false,
  ignoreClick,
  onExpand,
  onStartRename,
}: PageGroupChipProps) {
  const hue = pageGroupColorVar(color);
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
        'flex h-[28px] max-w-[200px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-label font-medium leading-[1.25] transition-[color,background-color,transform] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30',
        activePageName
          ? 'text-foreground'
          : 'text-foreground-secondary hover:text-foreground',
        dropActive && 'ring-2 ring-primary/40',
        isDragging && 'opacity-40',
      )}
      style={{
        backgroundColor: activePageName
          ? 'var(--app-toolbar-active-bg)'
          : `color-mix(in srgb, ${hue} 12%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hue} 24%, transparent)`,
      }}
    >
      <span
        aria-hidden='true'
        className='size-1.5 shrink-0 rounded-full'
        style={{ backgroundColor: hue }}
      />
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
    </button>
  );
}
