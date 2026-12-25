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

  // `isolate`: the shell's own layers (the titlebar's tab strip sits at
  // APP_SHELL_FOREGROUND_Z_INDEX + 1 to cover the work surface's join) stack
  // only among themselves. Without it they competed at the page root with the
  // dialogs, popovers and viewers portaled to <body>, and the active page tab
  // drew over a full-screen preview.
  return (
    <section
      className={cn(
        'relative isolate grid h-screen min-h-0 overflow-hidden',
        className,
      )}
      data-app-shell-frame=''
      style={frameStyle}
      {...props}
    >
      {children}
    </section>
  );
}
