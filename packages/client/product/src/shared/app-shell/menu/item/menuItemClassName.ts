import { cn } from '@repo/ui-kit/utils/cn';

type MenuItemPresentation = 'interactive' | 'disabled';

export function menuItemClassName(
  presentation: MenuItemPresentation,
  className?: string,
) {
  return cn(
    'flex h-7 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-menu-item font-normal transition-[color,background-color,transform] [&>svg]:size-3.5 [&>svg]:shrink-0',
    presentation === 'interactive'
      ? 'text-app-menu hover:bg-app-control-hover hover:text-foreground active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 aria-[current=page]:bg-app-menu-selected aria-[current=page]:text-foreground-subtle aria-[current=page]:hover:text-foreground aria-[pressed=true]:bg-app-menu-selected aria-[pressed=true]:text-foreground-subtle aria-[pressed=true]:hover:text-foreground'
      : 'cursor-default text-app-label-muted',
    className,
  );
}
