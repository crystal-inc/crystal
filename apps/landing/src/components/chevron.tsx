import type { JSX } from 'react';

/** The mark of a control that opens a list: the header's menus, the footer's
 * language, a docs page's copy menu. */
export function Chevron({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      aria-hidden='true'
      className={className}
      fill='none'
      focusable='false'
      viewBox='0 0 12 12'
    >
      <path
        d='M3 4.5 6 7.5l3-3'
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth='1.25'
      />
    </svg>
  );
}
