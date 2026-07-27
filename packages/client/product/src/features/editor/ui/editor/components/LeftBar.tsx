import type { ReactNode } from 'react';

/** Vertical left bar slot for side toolbars. */
export function EditorLeftBar({ children }: { children: ReactNode }) {
  return <div className='flex shrink-0'>{children}</div>;
}
