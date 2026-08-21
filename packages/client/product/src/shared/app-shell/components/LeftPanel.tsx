import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { Panel, usePanelContext } from '@/shared/panel';
import { useAppShellContext } from '../context/AppShellContext';

export interface AppShellLeftPanelProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
}

export function AppShellLeftPanel({
  children,
  className,
  style,
  'aria-label': ariaLabel = 'Left panel',
  ...props
}: AppShellLeftPanelProps) {
  const {
    state: { leftCollapsed },
  } = useAppShellContext();
  const {
    state: { size: width },
  } = usePanelContext();

  return (
    <aside
      {...props}
      aria-label={ariaLabel}
      aria-hidden={leftCollapsed}
      className={cn(
        'relative min-h-0 shrink-0 overflow-hidden pointer-events-auto',
        className,
      )}
      style={{
        ...style,
        gridColumn: 1,
        gridRow: '1 / 3',
        width: leftCollapsed ? 0 : width,
      }}
    >
      {leftCollapsed ? null : (
        <>
          {children}
          <Panel.ResizeHandle />
        </>
      )}
    </aside>
  );
}
