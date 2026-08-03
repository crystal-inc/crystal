import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { APP_SHELL_BAR_HEIGHT } from '../metrics';

export function AppShellTopBar({
  children,
  className,
  style,
  ...props
}: ComponentPropsWithoutRef<'header'>) {
  return (
    <header
      className={cn(
        'relative flex shrink-0 items-center bg-app-shell pointer-events-auto',
        className,
      )}
      style={{
        ...style,
        gridColumn: 2,
        gridRow: 1,
        height: APP_SHELL_BAR_HEIGHT,
      }}
      {...props}
    >
      <div
        aria-hidden='true'
        className='absolute inset-0'
        data-tauri-drag-region
      />
      <div className='window-drag-region-content relative flex h-full w-full items-center pointer-events-none'>
        {children}
      </div>
    </header>
  );
}
