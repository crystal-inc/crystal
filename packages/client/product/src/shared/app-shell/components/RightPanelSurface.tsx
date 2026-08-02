import type { ReactNode } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import { RIGHT_PANEL_MODULE_RADIUS } from '../metrics';

interface AppShellRightPanelSurfaceProps {
  children: ReactNode;
  className?: string;
}

export function AppShellRightPanelSurface({
  children,
  className,
}: AppShellRightPanelSurfaceProps) {
  return (
    <FloatingContainer
      as='div'
      radius={RIGHT_PANEL_MODULE_RADIUS}
      data-app-shell-right-panel-surface=''
      className={cn(
        'flex h-full min-h-0 w-full flex-col pointer-events-auto',
        className,
      )}
    >
      {children}
    </FloatingContainer>
  );
}
