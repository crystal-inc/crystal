import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import {
  RIGHT_PANEL_OFFSET,
  RIGHT_PANEL_TOP,
  RIGHT_PANEL_WIDTH,
} from '../metrics';

interface AppShellRightOverlayProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
  width?: number;
  offset?: number;
  topOffset?: number;
}

export function AppShellRightOverlay({
  children,
  width = RIGHT_PANEL_WIDTH,
  offset = RIGHT_PANEL_OFFSET,
  topOffset = RIGHT_PANEL_TOP,
  className,
  style,
  'aria-label': ariaLabel = 'Right overlay',
  ...props
}: AppShellRightOverlayProps) {
  const {
    state: { rightCollapsed },
  } = useAppShellContext();

  return (
    <aside
      {...props}
      aria-label={ariaLabel}
      aria-hidden={rightCollapsed}
      className={cn('z-40 min-h-0 overflow-hidden', className)}
      style={{
        ...style,
        position: 'absolute',
        top: topOffset,
        right: offset,
        bottom: offset,
        width: rightCollapsed ? 0 : width,
      }}
    >
      {rightCollapsed ? null : children}
    </aside>
  );
}
