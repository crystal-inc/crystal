import type { ReactNode } from 'react';

/**
 * The one tile an app or agent mark sits in. `row` is the settings row's quiet well; `rail` is
 * the picker rail's bare 36 px tile, which takes the colour of the rail that holds it.
 */
export function AppMark({
  children,
  size = 'row',
}: {
  readonly children: ReactNode;
  readonly size?: 'row' | 'rail';
}) {
  return (
    <span
      className={
        size === 'rail'
          ? 'flex size-9 shrink-0 items-center justify-center rounded-[8px]'
          : 'flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--dashboard-well)] text-[var(--dashboard-text)]'
      }
    >
      {children}
    </span>
  );
}
