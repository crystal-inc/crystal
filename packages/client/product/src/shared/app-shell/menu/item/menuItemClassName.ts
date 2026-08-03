import { cn } from '@repo/ui-kit/utils/cn';

type MenuItemPresentation = 'interactive' | 'disabled';
type MenuItemDensity = 'compact' | 'comfortable';
type MenuItemSelectionSurface = 'menu' | 'toolbar';

interface MenuItemClassNameOptions {
  density?: MenuItemDensity;
  selectionSurface?: MenuItemSelectionSurface;
}

export function menuItemClassName(
  presentation: MenuItemPresentation,
  className?: string,
  {
    density = 'compact',
    selectionSurface = 'menu',
  }: MenuItemClassNameOptions = {},
) {
  return cn(
    'flex w-full items-center gap-2.5 rounded-[10px] text-left text-menu-item font-normal transition-[color,background-color,transform] [&>svg]:size-3.5 [&>svg]:shrink-0',
    density === 'comfortable' ? 'h-8 px-3' : 'h-7 px-2',
    presentation === 'interactive'
      ? cn(
          'text-app-menu hover:bg-app-control-hover hover:text-foreground active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 aria-[current=page]:hover:text-foreground aria-[pressed=true]:hover:text-foreground',
          selectionSurface === 'toolbar'
            ? 'aria-[current=page]:bg-[var(--app-toolbar-active-bg)] aria-[current=page]:text-foreground aria-[pressed=true]:bg-[var(--app-toolbar-active-bg)] aria-[pressed=true]:text-foreground'
            : 'aria-[current=page]:bg-app-menu-selected aria-[current=page]:text-foreground-subtle aria-[pressed=true]:bg-app-menu-selected aria-[pressed=true]:text-foreground-subtle',
        )
      : 'cursor-default text-app-label-muted',
    className,
  );
}
