import { useState } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePrimaryNav } from './PrimaryNavContext';
import { TOP_BAR_VIEWS, type SidebarView } from './sidebarViews';

/**
 * Resource-view chips of the top bar — one per view. The row that places them
 * (right-aligned, sized to the properties-panel column so the cluster lines up
 * with the inspector below) belongs to the top-bar composition, not here, so
 * the trailing preview action can share that same column.
 *
 * A chip shows its label only while it is the active view — or, once the
 * pointer enters the cluster, only while it is the hovered one, so hovering a
 * neighbour collapses the active chip instead of widening the row.
 */
export function TopBarResources() {
  const { view, setView } = usePrimaryNav();
  const [hovered, setHovered] = useState<SidebarView | null>(null);

  // No window-level views today — render nothing rather than an empty row that
  // still takes its place in the trailing cluster's layout.
  if (TOP_BAR_VIEWS.length === 0) return null;

  return (
    <div
      className='flex h-full shrink-0 items-center gap-1.5'
      onMouseLeave={() => setHovered(null)}
    >
      {TOP_BAR_VIEWS.map(({ key, label, Icon }) => {
        const active = view === key;
        const isHovered = hovered === key;
        const expanded = hovered === null ? active : isHovered;

        return (
          <button
            key={key}
            type='button'
            aria-pressed={active}
            onClick={() => setView(active ? 'file' : key)}
            onMouseEnter={() => setHovered(key)}
            className={cn(
              'group flex h-[30px] min-w-[30px] items-center justify-center rounded-xl text-label font-medium leading-[1.25] transition-[color,background-color,transform] duration-200 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-foreground/30',
              expanded ? 'gap-2 px-2.5' : 'gap-0 px-2',
              active || isHovered
                ? 'bg-app-surface text-foreground'
                : 'bg-transparent text-foreground-secondary hover:bg-app-surface hover:text-foreground',
            )}
            style={
              active ? { boxShadow: 'var(--app-surface-shadow)' } : undefined
            }
          >
            <span
              className={cn(
                'overflow-hidden whitespace-nowrap opacity-0 transition-[max-width,opacity] duration-200 motion-reduce:transition-none',
                expanded ? 'max-w-24 opacity-100' : 'max-w-0',
              )}
            >
              {label}
            </span>
            <Icon aria-hidden='true' size={16} />
          </button>
        );
      })}
    </div>
  );
}
