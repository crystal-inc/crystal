import type { IconProps } from '@repo/ui-kit/icons';

/**
 * "Ignore auto layout": a frame whose children are stacked in a flow (the two
 * bars) while one element floats freely at its own position (the solid
 * square) — the element this toggle takes out of the flow.
 */
export function AbsolutePositionIcon({ size = 14, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 14 14'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      strokeLinecap='round'
      aria-hidden
      {...rest}
    >
      <rect x='1.5' y='1.5' width='11' height='11' rx='2' />
      <path d='M4 8h3M4 10.25h3' strokeWidth='1.25' />
      <rect
        x='7.75'
        y='3.75'
        width='2.75'
        height='2.75'
        rx='0.6'
        fill='currentColor'
        stroke='none'
      />
    </svg>
  );
}
