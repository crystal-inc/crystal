import type { ReactNode } from 'react';

/** An app's logo at the head of a settings row, on the card's quiet well. */
export function AppMark({ children }: { readonly children: ReactNode }) {
  return (
    <span className='flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--dashboard-well)] text-[var(--dashboard-text)]'>
      {children}
    </span>
  );
}
