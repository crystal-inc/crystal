import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { DEFAULT_WORK_SURFACE_COLOR } from '../../work-surface';

interface WorkSurfaceStyle extends CSSProperties {
  '--foreground'?: string;
  '--foreground-secondary'?: string;
  '--foreground-muted'?: string;
  '--foreground-subtle'?: string;
  '--surface-hover'?: string;
  '--app-surface-bg'?: string;
  '--app-control-bg'?: string;
  '--app-control-hover-bg'?: string;
  '--app-menu-fg'?: string;
  '--app-menu-selected-bg'?: string;
  '--color-foreground'?: string;
  '--color-foreground-secondary'?: string;
  '--color-foreground-muted'?: string;
  '--color-foreground-subtle'?: string;
  '--color-surface-hover'?: string;
  '--color-app-surface'?: string;
  '--color-app-control'?: string;
  '--color-app-control-hover'?: string;
  '--color-app-menu'?: string;
  '--color-app-menu-selected'?: string;
}

export function AppShellWorkSurface({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  const workSurfaceStyle: WorkSurfaceStyle = {
    backgroundColor: DEFAULT_WORK_SURFACE_COLOR,
    colorScheme: 'light',
    '--foreground': '#111318',
    '--foreground-secondary': '#111318',
    '--foreground-muted': '#111318',
    '--foreground-subtle': '#484848',
    '--surface-hover': 'rgba(255, 255, 255, 0.85)',
    '--app-surface-bg': '#ffffff',
    '--app-control-bg': '#f3f3f3',
    '--app-control-hover-bg': '#ededed',
    '--app-menu-fg': '#626262',
    '--app-menu-selected-bg': '#e3e3e3',
    '--color-foreground': 'var(--foreground)',
    '--color-foreground-secondary': 'var(--foreground-secondary)',
    '--color-foreground-muted': 'var(--foreground-muted)',
    '--color-foreground-subtle': 'var(--foreground-subtle)',
    '--color-surface-hover': 'var(--surface-hover)',
    '--color-app-surface': 'var(--app-surface-bg)',
    '--color-app-control': 'var(--app-control-bg)',
    '--color-app-control-hover': 'var(--app-control-hover-bg)',
    '--color-app-menu': 'var(--app-menu-fg)',
    '--color-app-menu-selected': 'var(--app-menu-selected-bg)',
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
