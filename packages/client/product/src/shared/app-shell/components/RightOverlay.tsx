import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { usePanelContext } from '@/shared/panel';

interface AppShellRightOverlayProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
}

export function AppShellRightOverlay({
  children,
  className,
  style,
  'aria-label': ariaLabel = 'Right overlay',
  ...props
}: AppShellRightOverlayProps) {
  const {
    state: { rightCollapsed },
  } = useAppShellContext();
  const {
    state: { width, offset, topOffset },
  } = usePanelContext();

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
