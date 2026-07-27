import type { IconProps } from '@repo/ui-kit/icons';

/**
 * Plain outlined rectangle — represents a "fixed" container axis (size locked
 * to the user-set value). Counterpart to HugIcon.
 */
export function FixedIcon({ size = 12, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 12 12'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.25'
      {...rest}
    >
      <rect x='1.5' y='1.5' width='9' height='9' />
    </svg>
  );
}
