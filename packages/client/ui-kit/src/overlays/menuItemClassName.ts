import { cn } from '../utils/cn';
import { MENU_ROW_RADIUS_CLASS_NAME } from './menuSurfaceMetrics';

type MenuItemPresentation = 'interactive' | 'disabled';
type MenuItemDensity = 'compact' | 'comfortable';
type MenuItemSelectionSurface = 'menu' | 'toolbar';
type MenuItemEmphasis = 'chrome' | 'content';

export const MENU_ITEM_GLYPH_PX = { chrome: 14, content: 12 } as const;

interface MenuItemClassNameOptions {
  density?: MenuItemDensity;
  selectionSurface?: MenuItemSelectionSurface;
  emphasis?: MenuItemEmphasis;
}

const INTERACTIVE_STATE_CLASS =
  'hover:bg-app-control-hover hover:text-foreground active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 aria-[current=page]:hover:text-foreground aria-[pressed=true]:hover:text-foreground aria-[checked=true]:hover:text-foreground';

const SELECTED_SURFACE_CLASS = {
  toolbar:
    'aria-[current=page]:bg-[var(--app-toolbar-active-bg)] aria-[current=page]:text-foreground aria-[pressed=true]:bg-[var(--app-toolbar-active-bg)] aria-[pressed=true]:text-foreground aria-[checked=true]:bg-[var(--app-toolbar-active-bg)] aria-[checked=true]:text-foreground',
  content:
    'aria-[current=page]:bg-[var(--panel-input-bg)] aria-[current=page]:text-foreground aria-[pressed=true]:bg-[var(--panel-input-bg)] aria-[pressed=true]:text-foreground aria-[checked=true]:bg-[var(--panel-input-bg)] aria-[checked=true]:text-foreground',
  chrome:
    'aria-[current=page]:bg-app-menu-selected aria-[current=page]:text-foreground-subtle aria-[pressed=true]:bg-app-menu-selected aria-[pressed=true]:text-foreground-subtle aria-[checked=true]:bg-app-menu-selected aria-[checked=true]:text-foreground-subtle',
} as const;

export function menuItemClassName(
  presentation: MenuItemPresentation,
  className?: string,
  {
    density = 'compact',
    selectionSurface = 'menu',
    emphasis = 'chrome',
  }: MenuItemClassNameOptions = {},
) {
  const content = emphasis === 'content';

  return cn(
    'flex w-full items-center gap-2.5 text-left font-normal transition-[color,background-color,transform] [&>svg]:size-3.5 [&>svg]:shrink-0',
    MENU_ROW_RADIUS_CLASS_NAME,
    content ? 'text-section-label' : 'text-menu-item [&>svg]:size-3.5',
    density === 'comfortable' ? 'h-8 px-3' : 'h-7 px-2',
    presentation === 'interactive'
      ? cn(
          content ? 'text-foreground' : 'text-app-menu',
          INTERACTIVE_STATE_CLASS,
          selectionSurface === 'toolbar'
            ? SELECTED_SURFACE_CLASS.toolbar
            : content
              ? SELECTED_SURFACE_CLASS.content
              : SELECTED_SURFACE_CLASS.chrome,
        )
      : 'cursor-default text-app-label-muted',
    className,
  );
}

export type { MenuItemEmphasis };
