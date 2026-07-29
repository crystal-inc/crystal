import type { ReactNode } from 'react';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell';

/** Horizontal top bar slot and native desktop window drag surface. */
export function EditorTopBar({ children }: { children: ReactNode }) {
  return (
    <div
      className='relative flex shrink-0 items-center bg-app-shell pointer-events-auto'
      style={{ height: APP_SHELL_BAR_HEIGHT }}
    >
      <div
        aria-hidden='true'
        className='absolute inset-0'
        data-tauri-drag-region
      />
      <div className='window-drag-region-content relative flex h-full w-full items-center pointer-events-none'>
        {children}
      </div>
    </div>
  );
}
