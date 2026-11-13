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

/** Switches every file collection between preview cards and rows. */
export function CollectionViewToggle({ className }: { className?: string }) {
  const { mode, setMode } = useCollectionViewMode();
  return (
    <div
      role='group'
      aria-label='File view'
      className={cn(
        'inline-flex h-8 shrink-0 items-center rounded-[8px] bg-[var(--dashboard-well,var(--app-control-bg))] p-0.5',
        className,
      )}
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
                'flex size-7 cursor-pointer items-center justify-center rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
                active
                  ? 'bg-[var(--dashboard-raised,var(--app-surface-bg))] text-[var(--dashboard-text,var(--foreground))] shadow-[var(--dashboard-shadow,var(--app-contour-shadow))]'
                  : 'bg-transparent text-[var(--dashboard-text-tertiary,var(--foreground-muted))] hover:text-[var(--dashboard-text,var(--foreground))]',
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
