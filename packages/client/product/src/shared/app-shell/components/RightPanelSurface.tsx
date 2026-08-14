import type { ReactNode } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import { RIGHT_PANEL_MODULE_RADIUS } from '../metrics';

interface AppShellRightPanelSurfaceProps {
  children: ReactNode;
  className?: string;
  height?: 'fill' | 'content';
}

export function AppShellRightPanelSurface({
  children,
  className,
  height = 'fill',
}: AppShellRightPanelSurfaceProps) {
  return (
    <FloatingContainer
      as='div'
      radius={RIGHT_PANEL_MODULE_RADIUS}
      data-app-shell-right-panel-surface=''
      className={cn(
        'relative flex min-h-0 w-full flex-col pointer-events-auto',
        height === 'content' ? 'h-fit max-h-full' : 'h-full',
        className,
      )}
    >
      {children}
    </FloatingContainer>
  );
}
