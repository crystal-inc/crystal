import type { ReactNode } from 'react';

export function PropertiesEmptyState({ children }: { children: ReactNode }) {
  return (
    <div className='flex h-7 items-center text-label text-editor-label-muted'>
      {children}
    </div>
  );
}
