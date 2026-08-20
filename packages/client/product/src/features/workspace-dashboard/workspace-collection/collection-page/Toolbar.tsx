import type { ComponentPropsWithoutRef } from 'react';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

// The second row of the titlebar: same height and same left edge as the route
// title above it, so a page's name and its actions sit on one axis. The
// separator belongs to the title row; this one closes the pair and carries
// none. Fixed height, so it does not wrap — a bar row that wraps clips.
export function CollectionPageToolbar({
  className = '',
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      role='toolbar'
      className={`flex shrink-0 items-center gap-2 px-3 ${className}`}
      style={{ height: APP_SHELL_BAR_HEIGHT, ...style }}
      {...props}
    />
  );
}
