import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { SIDEBAR_WIDTH } from '../metrics';

interface AppShellLeftPanelProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
  width?: number;
}

export function AppShellLeftPanel({
  children,
  width = SIDEBAR_WIDTH,
  className,
  style,
  'aria-label': ariaLabel = 'Left panel',
  ...props
}: AppShellLeftPanelProps) {
  const {
    state: { leftCollapsed },
  } = useAppShellContext();

  return (
    <aside
      {...props}
      aria-label={ariaLabel}
      aria-hidden={leftCollapsed}
      className={cn('min-h-0 shrink-0 overflow-hidden', className)}
      style={{
        ...style,
        gridColumn: 1,
        gridRow: '1 / 3',
        width: leftCollapsed ? 0 : width,
      }}
    >
      {leftCollapsed ? null : children}
    </aside>
  );
}
