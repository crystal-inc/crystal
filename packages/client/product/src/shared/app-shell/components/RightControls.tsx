import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { RIGHT_CONTROLS_TOP, RIGHT_PANEL_OFFSET } from '../metrics';

interface AppShellRightControlsProps extends Omit<
  ComponentPropsWithoutRef<'div'>,
  'children'
> {
  children: React.ReactNode;
  offset?: number;
  topOffset?: number;
}

export function AppShellRightControls({
  children,
  offset = RIGHT_PANEL_OFFSET,
  topOffset = RIGHT_CONTROLS_TOP,
  className,
  style,
  ...props
}: AppShellRightControlsProps) {
  return (
    <div
      className={cn(
        'absolute z-50 flex items-center gap-2 pointer-events-auto',
        className,
      )}
      style={{ top: topOffset, right: offset, ...style }}
      {...props}
    >
      {children}
    </div>
  );
}
