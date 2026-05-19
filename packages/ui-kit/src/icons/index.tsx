import type { JSX } from 'react';

// --- Corner Radius Icons ---

type Corner = 'tl' | 'tr' | 'bl' | 'br';

const CORNER_PATHS: Record<Corner, string> = {
  tl: 'M4 20V10a6 6 0 0 1 6-6h10',
  tr: 'M20 20V10a6 6 0 0 0-6-6H4',
  bl: 'M4 4v10a6 6 0 0 0 6 6h10',
  br: 'M20 4v10a6 6 0 0 1-6 6H4',
};

export function CornerRadiusIcon({ corner }: { corner: Corner }): JSX.Element {
  return (
    <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round">
      <path d={CORNER_PATHS[corner]} />
    </svg>
  );
}

export function UniformRadiusIcon(): JSX.Element {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      <path d="M5 20V8a4 4 0 0 1 4-4h12" />
    </svg>
  );
}

export function LinkCornersIcon(): JSX.Element {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="4" />
    </svg>
  );
}

export function UnlinkCornersIcon(): JSX.Element {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    </svg>
  );
}

export function SmoothingIcon(): JSX.Element {
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      <path d="M12 3c-5 0-9 4-9 9s4 9 9 9" />
      <path d="M12 3c5 0 9 4 9 9" />
    </svg>
  );
}

// --- Padding side icons (square outline + one bold side) ---

type Side = 'top' | 'right' | 'bottom' | 'left';

const SIDE_LINE: Record<Side, { x1: number; y1: number; x2: number; y2: number }> = {
  top:    { x1: 4,  y1: 4,  x2: 20, y2: 4 },
  right:  { x1: 20, y1: 4,  x2: 20, y2: 20 },
  bottom: { x1: 4,  y1: 20, x2: 20, y2: 20 },
  left:   { x1: 4,  y1: 4,  x2: 4,  y2: 20 },
};

function PaddingSideIcon({ side }: { side: Side }): JSX.Element {
  const { x1, y1, x2, y2 } = SIDE_LINE[side];
  return (
    <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
      <rect x="4" y="4" width="16" height="16" strokeWidth={1.25} opacity={0.35} />
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={3} />
    </svg>
  );
}

export const PaddingTopIcon = (): JSX.Element => <PaddingSideIcon side="top" />;
export const PaddingRightIcon = (): JSX.Element => <PaddingSideIcon side="right" />;
export const PaddingBottomIcon = (): JSX.Element => <PaddingSideIcon side="bottom" />;
export const PaddingLeftIcon = (): JSX.Element => <PaddingSideIcon side="left" />;

// --- Stroke Icons ---

export function StrokeWidthIcon(): JSX.Element {
  return (
    <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
      <line x1="4" y1="12" x2="20" y2="12" />
    </svg>
  );
}
