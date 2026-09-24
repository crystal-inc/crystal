import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAppThemeStore } from '../../stores/theme';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '../../work-surface';

export function AppShellWorkSurface({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  const theme = useAppThemeStore((state) => state.theme);
  const workSurfaceStyle = {
    backgroundColor: resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme),
    colorScheme: theme,
    ...style,
  };

  return (
    <div
      data-work-surface=''
      className={cn(
        'relative flex min-h-0 min-w-0 w-full flex-1 flex-col',
        className,
      )}
      style={workSurfaceStyle}
      {...props}
    >
      {children}
    </div>
  );
}
