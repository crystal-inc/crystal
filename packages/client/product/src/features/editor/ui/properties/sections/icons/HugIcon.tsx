import type { IconProps } from '@repo/ui-kit/icons';

/**
 * Square content with corner brackets pointing inward — represents
 * "container hugs its contents".
 */
export function HugIcon({ size = 12, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 12 12'
      fill='none'
      stroke='currentColor'
      strokeWidth='1'
      strokeLinecap='round'
      {...rest}
    >
      <path d='M1 3 V1 H3 M9 1 H11 V3 M11 9 V11 H9 M3 11 H1 V9' />
      <rect x='3.5' y='3.5' width='5' height='5' />
    </svg>
  );
}
