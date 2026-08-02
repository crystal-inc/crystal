import { useState } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { usePrimaryNav } from './PrimaryNavContext';
import { TOP_BAR_VIEWS, type SidebarView } from './sidebarViews';
import { PROPERTIES_PANEL_DEFAULT_WIDTH } from '@/shared/app-shell';

/**
 * Right cluster of the top bar: one chip per resource view, sized to the
 * properties-panel column so the chips line up with the inspector below.
 *
 * A chip shows its label only while it is the active view — or, once the
 * pointer enters the cluster, only while it is the hovered one, so hovering a
 * neighbour collapses the active chip instead of widening the row.
 */
export function TopBarResources() {
  const { view, setView } = usePrimaryNav();
  const [hovered, setHovered] = useState<SidebarView | null>(null);

  return (
    <div className='pointer-events-auto ml-auto flex items-center'>
      <div
        className='mr-3 flex h-full shrink-0 items-center justify-end gap-1.5'
        style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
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
                'group flex h-[30px] min-w-[30px] items-center justify-center rounded-xl text-label font-medium leading-[1.25] transition-[color,background-color,transform] duration-200 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30',
                expanded ? 'gap-2 px-2.5' : 'gap-0 px-2',
                active || isHovered
                  ? 'bg-app-surface text-foreground'
                  : 'bg-transparent text-foreground-secondary hover:bg-app-surface hover:text-foreground',
              )}
              style={
                active
                  ? { boxShadow: 'var(--app-surface-shadow)' }
                  : undefined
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
    </div>
  );
}
