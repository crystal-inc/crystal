import type { ReactNode } from 'react';

/** Horizontal top bar slot and native desktop window drag surface. */
export function EditorTopBar({ children }: { children: ReactNode }) {
  return (
    <div className='relative flex h-[42px] shrink-0 items-center bg-editor-shell pointer-events-auto'>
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
