import type { ComponentProps } from 'react';
import { cn } from '../utils/cn';

interface ScrollAreaProps extends ComponentProps<'div'> {
  orientation?: 'vertical' | 'horizontal' | 'both';
}

const OVERFLOW: Record<NonNullable<ScrollAreaProps['orientation']>, string> = {
  vertical: 'overflow-y-auto overflow-x-hidden',
  horizontal: 'overflow-x-auto overflow-y-hidden',
  both: 'overflow-auto',
};

/** Scrollable container with a thin, theme-aware custom scrollbar.
 *  Visual styling lives under the `.scrollbar-themed` class in the consumer's
 *  global stylesheet (apps/web sets up `--scrollbar-thumb*` CSS variables in
 *  index.css). Falls back to the browser default if not defined. */
export function ScrollArea({
  className,
  orientation = 'vertical',
  ...props
}: ScrollAreaProps) {
  return (
    <div
      {...props}
      className={cn(OVERFLOW[orientation], 'scrollbar-themed', className)}
    />
  );
}
