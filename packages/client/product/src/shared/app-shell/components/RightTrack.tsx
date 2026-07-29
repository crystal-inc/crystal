import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppShellContext } from '../context/AppShellContext';
import { usePanelContext } from '@/shared/panel';

interface AppShellRightTrackProps extends Omit<
  ComponentPropsWithoutRef<'aside'>,
  'children'
> {
  children: React.ReactNode;
}

export function AppShellRightTrack({
  children,
  className,
  style,
  'aria-label': ariaLabel = 'Right panel',
  ...props
}: AppShellRightTrackProps) {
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
      className={cn(
        'relative min-h-0 shrink-0 overflow-hidden',
        className,
      )}
      style={{
        ...style,
        width: rightCollapsed ? 0 : width + offset,
      }}
    >
      {rightCollapsed ? null : (
        <div
          className='absolute'
          style={{
            top: topOffset,
            right: offset,
            bottom: offset,
            width,
          }}
        >
          {children}
        </div>
      )}
    </aside>
  );
}
