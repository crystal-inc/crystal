import type { ReactNode } from 'react';

/** A decorative app or agent mark, sized like the icons beside other row labels. */
export function AppMark({ children }: { readonly children: ReactNode }) {
  return (
    <span
      aria-hidden='true'
      className='relative flex size-4 shrink-0 items-center justify-center [&>img]:size-full [&>svg]:size-full'
    >
      {children}
    </span>
  );
}
