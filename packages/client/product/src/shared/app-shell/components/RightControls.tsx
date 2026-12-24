import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { RIGHT_PANEL_OFFSET } from '../metrics';

/** Controls in the canvas's top right corner, on the margin panels keep from it. */
export function AppShellRightControls({
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      className={cn(
        'absolute z-50 flex items-center gap-2 pointer-events-auto',
        className,
      )}
      style={{ top: RIGHT_PANEL_OFFSET, right: RIGHT_PANEL_OFFSET, ...style }}
      {...props}
    />
  );
}
