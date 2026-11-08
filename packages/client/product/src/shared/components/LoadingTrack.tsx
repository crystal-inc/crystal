import type { ReactNode } from 'react';

/**
 * The product's loading bar: a faint track with a soft band sweeping it, so a bar that has no
 * progress to report still never reads as frozen. `children` is the fill, for a caller that knows
 * how far it has come (opening a file); without it the bar is indeterminate. Decorative — whoever
 * renders it announces the loading state.
 */
export function LoadingTrack({ children }: { readonly children?: ReactNode }) {
  return (
    <span
      aria-hidden='true'
      className='relative block h-1.5 w-44 overflow-hidden rounded-full bg-foreground/10'
    >
      <span
        data-opening-shimmer=''
        className='editor-opening-shimmer absolute inset-y-0 left-0 w-1/2 bg-linear-to-r from-transparent via-foreground/20 to-transparent'
      />
      {children}
    </span>
  );
}

/**
 * A loading state for a whole region — a screen, a pane: the bar at its centre, and what is
 * loading said once, to assistive technology only.
 */
export function LoadingIndicator({ label }: { readonly label: string }) {
  return (
    <div
      role='status'
      aria-busy='true'
      className='absolute inset-0 flex items-center justify-center'
    >
      <LoadingTrack />
      <span className='sr-only'>{label}</span>
    </div>
  );
}
