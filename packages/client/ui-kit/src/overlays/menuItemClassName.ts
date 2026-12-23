import { cn } from '../utils/cn';

type MenuItemPresentation = 'interactive' | 'disabled';
type MenuItemEmphasis = 'chrome' | 'content';

export const MENU_ITEM_GLYPH_PX = { chrome: 14, content: 12 } as const;

interface MenuItemClassNameOptions {
  emphasis?: MenuItemEmphasis;
}

const INTERACTIVE_STATE_CLASS =
  'cursor-pointer hover:bg-app-control-hover hover:text-foreground active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 aria-[current=page]:hover:text-foreground aria-[pressed=true]:hover:text-foreground aria-[checked=true]:hover:text-foreground';

const SELECTED_SURFACE_CLASS = {
  content:
    'aria-[current=page]:bg-[var(--panel-input-bg)] aria-[current=page]:text-foreground aria-[pressed=true]:bg-[var(--panel-input-bg)] aria-[pressed=true]:text-foreground aria-[checked=true]:bg-[var(--panel-input-bg)] aria-[checked=true]:text-foreground',
  chrome:
    'aria-[current=page]:bg-app-menu-selected aria-[current=page]:text-foreground-subtle aria-[pressed=true]:bg-app-menu-selected aria-[pressed=true]:text-foreground-subtle aria-[checked=true]:bg-app-menu-selected aria-[checked=true]:text-foreground-subtle',
} as const;

/** A row of a list that stays on screen; what opens over it wears `menuRowClassName`. */
export function menuItemClassName(
  presentation: MenuItemPresentation,
  className?: string,
  { emphasis = 'chrome' }: MenuItemClassNameOptions = {},
) {
  const content = emphasis === 'content';

  return cn(
    'flex h-7 w-full items-center gap-2.5 rounded-[6px] px-2 text-left font-normal transition-[color,background-color,transform] [&>svg]:size-3.5 [&>svg]:shrink-0',
    content ? 'text-section-label' : 'text-menu-item [&>svg]:size-3.5',
    presentation === 'interactive'
      ? cn(
          content ? 'text-foreground' : 'text-app-menu',
          INTERACTIVE_STATE_CLASS,
          SELECTED_SURFACE_CLASS[emphasis],
        )
      : 'cursor-default text-app-label-muted',
    className,
  );
}

export type { MenuItemEmphasis };
