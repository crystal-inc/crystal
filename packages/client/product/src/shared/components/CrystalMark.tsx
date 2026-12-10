import type { CSSProperties, SVGProps } from 'react';

/** The mark's two shapes, the arc and the dot, in a 388 × 386 box from (0, 0). */
export const CRYSTAL_MARK_PATHS = [
  'M189.553 0.3652C224.033 -3.5168 254.473 24.0667 257.513 58.1597C258.798 74.3097 253.603 90.308 243.078 102.623C226.123 122.832 207.358 125.37 183.158 125.987C169.548 126.334 150.023 138.031 141.758 148.665C131.193 162.264 124.738 182.266 126.843 199.666C128.653 226.469 149.803 254.822 177.353 259.216C199.953 262.821 213.658 257.702 234.343 274.557C247.993 285.779 256.573 302.007 258.163 319.608C261.133 351.882 233.338 382.907 201.508 385.647C175.118 387.51 154.028 376.974 140.528 353.543C136.223 346.072 134.063 337.076 129.193 328.44C119.538 310.968 106.9829 295.266 92.0579 282.009C80.0179 271.55 66.6779 262.696 52.3629 255.667C40.9879 250.146 33.3929 248.685 23.2129 240.508C10.2029 230.205 1.9329 215.064 0.2929 198.552C-0.6921 188.682 0.8379 180.625 4.4229 171.43C15.7629 142.344 36.2679 139.831 60.4179 126.455C76.1229 117.755 95.143 103.3827 106.888 90.0417C114.058 81.8927 125.703 66.9692 130.078 57.3922C135.923 44.6142 137.203 33.6662 147.053 22.2152C158.408 9.0162 172.413 2.0722 189.553 0.3652Z',
  'M318.663 130.937C353.163 127.32 384.058 152.372 387.648 186.876C391.233 221.379 366.158 252.252 331.648 255.811C297.183 259.366 266.358 234.324 262.773 199.861C259.188 165.398 284.203 134.549 318.663 130.937Z',
] as const;
export const CRYSTAL_MARK_SIZE = { width: 388.2, height: 386 } as const;

interface CrystalMarkProps extends Omit<SVGProps<SVGSVGElement>, 'fill'> {
  solid?: boolean;
}

/** The editor's two-part Crystal mark: the arc and the dot. */
export function CrystalMark({ solid = false, ...props }: CrystalMarkProps) {
  return (
    <svg
      {...props}
      viewBox='-32 -32 452 450'
      fill={solid ? 'currentColor' : 'none'}
      stroke={solid ? 'none' : 'currentColor'}
      strokeWidth={32}
      strokeLinecap='round'
      strokeLinejoin='round'
      aria-hidden='true'
      focusable='false'
    >
      {CRYSTAL_MARK_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/**
 * The mark pressed into the surface behind it rather than printed on it: a
 * near-background fill lit by a highlight and a soft shadow.
 */
export function embossedMarkStyle(theme: 'light' | 'dark'): CSSProperties {
  return {
    color: theme === 'dark' ? '#414141' : '#F2F3F5',
    filter:
      theme === 'dark'
        ? 'drop-shadow(1px 2px 2px rgba(0,0,0,0.24))'
        : 'drop-shadow(-1px -1px 1.5px rgba(255,255,255,0.92)) drop-shadow(1.5px 2px 2.5px rgba(31,36,48,0.055))',
  };
}
