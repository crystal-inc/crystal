import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { APP_SHELL_BAR_HEIGHT } from '../metrics';

interface AppShellFrameStyle extends CSSProperties {
  '--app-shell-bar-height': string;
}

export function AppShellFrame({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'section'>) {
  const frameStyle: AppShellFrameStyle = {
    ...style,
    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
    gridTemplateRows: `${APP_SHELL_BAR_HEIGHT}px minmax(0, 1fr)`,
    '--app-shell-bar-height': `${APP_SHELL_BAR_HEIGHT}px`,
  };

  return (
    <section
      className={cn(
        'relative grid h-screen min-h-0 overflow-hidden',
        className,
      )}
      style={frameStyle}
      {...props}
    >
      {children}
    </section>
  );
}
