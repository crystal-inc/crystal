import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';

/**
 * One opaque left-side surface shared by the navigation panel and any
 * additional work spaces opened beside it. The full-window canvas sits below
 * the shell, so this owner must paint the gaps between its child sections.
 */
export function AppShellLeftPanelGroup({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      {...props}
      data-app-shell-left-panel-group=''
      className={cn(
        'relative flex min-h-0 shrink-0 overflow-hidden pointer-events-auto',
        className,
      )}
      style={{ backgroundColor: 'var(--app-surface-bg)', ...style }}
    >
      {children}
    </div>
  );
}
