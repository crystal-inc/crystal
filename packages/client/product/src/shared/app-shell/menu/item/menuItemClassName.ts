import { cn } from '@repo/ui-kit/utils/cn';

type MenuItemPresentation = 'interactive' | 'disabled';
type MenuItemDensity = 'compact' | 'comfortable';
type MenuItemSelectionSurface = 'menu' | 'toolbar';

/**
 * Which vocabulary the item speaks.
 *
 * `chrome` is the window-menu voice: a tier larger and a muted ink, so nav
 * entries read as part of the shell around the document.
 *
 * `content` is for an item standing among document rows — the editor sidebar,
 * where the same list also shows layers. It matches those rows' size and ink,
 * so one column doesn't mix two type scales and two greys.
 */
type MenuItemEmphasis = 'chrome' | 'content';

/**
 * The leading glyph's size, per emphasis, in pixels.
 *
 * Stated as a number as well as a class because it is also a LAYOUT fact: a
 * surface lining rows up under a row that leads with an icon has to know how
 * wide that icon is, and reading it off the class name is how the two drift.
 * The pair below is the one place they are declared together.
 */
export const MENU_ITEM_GLYPH_PX = { chrome: 14, content: 12 } as const;

interface MenuItemClassNameOptions {
  density?: MenuItemDensity;
  selectionSurface?: MenuItemSelectionSurface;
  emphasis?: MenuItemEmphasis;
}

const INTERACTIVE_STATE_CLASS =
  'hover:bg-app-control-hover hover:text-foreground active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 aria-[current=page]:hover:text-foreground aria-[pressed=true]:hover:text-foreground aria-[checked=true]:hover:text-foreground';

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
    // One class only, for the reason given below. The toolbar keeps its own
    // rounder corner: its rows sit inside a pill-shaped surface, where `md`
    // would read as a square inside a curve. Every other menu is a flat list.
    selectionSurface === 'toolbar' ? 'rounded-[12px]' : 'rounded-md',
    // One class only — `cn` is clsx, not tailwind-merge, so emitting both
    // sizes would leave the winner to stylesheet order rather than intent.
    //
    // The GLYPH follows the emphasis too: `content` claims to match the rows a
    // document surface already shows, and the layer rows it sits among draw
    // their icons at 12. Keep these in step with `MENU_ITEM_GLYPH_PX`.
    content
      ? 'text-section-label [&>svg]:size-3'
      : 'text-menu-item [&>svg]:size-3.5',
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
