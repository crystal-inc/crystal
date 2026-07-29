import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { RIGHT_PANEL_WIDTH } from '../metrics';

interface AppShellRightTrackProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
  width?: number;
}

export function AppShellRightTrack({
  children,
  width = RIGHT_PANEL_WIDTH,
  className,
  style,
  'aria-label': ariaLabel = 'Right panel',
  ...props
}: AppShellRightTrackProps) {
  const {
    state: { rightCollapsed },
  } = useAppShellContext();

  return (
    <aside
      {...props}
      aria-label={ariaLabel}
      aria-hidden={rightCollapsed}
      className={cn('min-h-0 shrink-0 overflow-hidden', className)}
      style={{
        ...style,
        gridColumn: 3,
        gridRow: 2,
        width: rightCollapsed ? 0 : width,
      }}
    >
      {rightCollapsed ? null : children}
    </aside>
  );
}
