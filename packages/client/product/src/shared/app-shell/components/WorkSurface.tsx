import type { ComponentPropsWithoutRef, CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { DEFAULT_WORK_SURFACE_COLOR } from '../../work-surface';

interface WorkSurfaceStyle extends CSSProperties {
  '--foreground'?: string;
  '--foreground-secondary'?: string;
  '--foreground-muted'?: string;
  '--foreground-subtle'?: string;
  '--surface-hover'?: string;
  '--editor-surface-bg'?: string;
  '--editor-control-bg'?: string;
  '--editor-control-hover-bg'?: string;
  '--color-foreground'?: string;
  '--color-foreground-secondary'?: string;
  '--color-foreground-muted'?: string;
  '--color-foreground-subtle'?: string;
  '--color-surface-hover'?: string;
  '--color-editor-surface'?: string;
  '--color-editor-control'?: string;
  '--color-editor-control-hover'?: string;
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
    '--editor-surface-bg': '#ffffff',
    '--editor-control-bg': '#f3f3f3',
    '--editor-control-hover-bg': '#ededed',
    '--color-foreground': 'var(--foreground)',
    '--color-foreground-secondary': 'var(--foreground-secondary)',
    '--color-foreground-muted': 'var(--foreground-muted)',
    '--color-foreground-subtle': 'var(--foreground-subtle)',
    '--color-surface-hover': 'var(--surface-hover)',
    '--color-editor-surface': 'var(--editor-surface-bg)',
    '--color-editor-control': 'var(--editor-control-bg)',
    '--color-editor-control-hover': 'var(--editor-control-hover-bg)',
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
