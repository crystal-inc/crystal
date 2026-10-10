import type { IconProps } from '@repo/ui-kit/icons';

/**
 * Glyphs for the auto layout settings, drawn so the choice reads without a
 * caption: three overlapping cards for canvas stacking (the solid one is on
 * top), and a frame's thick inside stroke with a child for stroke inclusion.
 */
function Glyph({
  size = 14,
  children,
  ...rest
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 14 14'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      strokeLinejoin='round'
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

/** The last card in the flow covers the ones before it. */
export function LastOnTopIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d='M7 4V1H1v6h3' />
      <path d='M10 7V4H4v6h3' />
      <rect x='7' y='7' width='6' height='6' rx='1' fill='currentColor' />
    </Glyph>
  );
}

/** The first card in the flow covers the ones after it. */
export function FirstOnTopIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <path d='M10 7h3v6H7v-3' />
      <path d='M7 4h3v6H4V7' />
      <rect x='1' y='1' width='6' height='6' rx='1' fill='currentColor' />
    </Glyph>
  );
}

/** An inside stroke pushes the child in, like padding. */
export function StrokeIncludedIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect x='2' y='2' width='10' height='10' rx='1.5' strokeWidth='2' />
      <rect
        x='5'
        y='5'
        width='4'
        height='4'
        rx='0.5'
        fill='currentColor'
        stroke='none'
      />
    </Glyph>
  );
}

/** The child ignores the inside stroke and runs under it. */
export function StrokeExcludedIcon(props: IconProps) {
  return (
    <Glyph {...props}>
      <rect
        x='2'
        y='2'
        width='10'
        height='10'
        rx='1.5'
        strokeWidth='2'
        strokeOpacity='0.45'
      />
      <rect
        x='1'
        y='4.5'
        width='7'
        height='5'
        rx='0.5'
        fill='currentColor'
        stroke='none'
      />
    </Glyph>
  );
}
