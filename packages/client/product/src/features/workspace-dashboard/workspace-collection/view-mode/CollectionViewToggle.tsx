import { LayoutGrid, List, type IconComponent } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { CollectionViewMode } from './collectionViewModeStore';
import { useCollectionViewMode } from './useCollectionViewMode';

const OPTIONS: readonly {
  mode: CollectionViewMode;
  label: string;
  Icon: IconComponent;
}[] = [
  { mode: 'grid', label: 'Grid view', Icon: LayoutGrid },
  { mode: 'list', label: 'List view', Icon: List },
];

/** Switches every file collection between preview cards and rows, flat like the bar it sits in. */
export function CollectionViewToggle({ className }: { className?: string }) {
  const { mode, setMode } = useCollectionViewMode();
  return (
    <div
      role='group'
      aria-label='File view'
      className={cn('flex shrink-0 items-center gap-0.5', className)}
    >
      {OPTIONS.map(({ mode: option, label, Icon }) => {
        const active = option === mode;
        return (
          <Tooltip key={option} label={label}>
            <button
              type='button'
              aria-label={label}
              aria-pressed={active}
              onClick={() => setMode(option)}
              className={cn(
                'flex size-[26px] cursor-pointer items-center justify-center rounded-[8px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
                active
                  ? 'bg-[var(--dashboard-control)] text-[var(--dashboard-text)]'
                  : 'text-[var(--dashboard-text-tertiary)] hover:bg-[var(--dashboard-hover)] hover:text-[var(--dashboard-text)]',
              )}
            >
              <Icon aria-hidden size={16} strokeWidth={1.5} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
