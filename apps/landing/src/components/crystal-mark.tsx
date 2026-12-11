import { useId, type JSX } from 'react';

/** The two path outlines of the mark, shared with the intro animation. */
export const CRYSTAL_MARK_PATHS = [
  'M189.553 0.365202C224.033 -3.5163 254.473 24.0667 257.513 58.1597C258.798 74.3097 253.603 90.3077 243.078 102.623C226.123 122.832 207.358 125.37 183.158 125.987C169.548 126.334 150.023 138.031 141.758 148.665C131.193 162.264 124.738 182.266 126.843 199.666C128.653 226.469 149.803 254.822 177.353 259.216C199.953 262.821 213.658 257.702 234.343 274.557C247.993 285.779 256.573 302.007 258.163 319.608C261.133 351.882 233.338 382.907 201.508 385.647C175.118 387.51 154.028 376.974 140.528 353.543C136.223 346.072 134.063 337.076 129.193 328.44C119.538 310.968 106.983 295.266 92.0579 282.009C80.0179 271.55 66.6779 262.696 52.3629 255.667C40.9879 250.146 33.3929 248.685 23.2129 240.508C10.2029 230.205 1.93288 215.064 0.292882 198.552C-0.692118 188.682 0.837886 180.625 4.42289 171.43C15.7629 142.344 36.2679 139.831 60.4179 126.455C76.1229 117.755 95.1429 103.383 106.888 90.0417C114.058 81.8927 125.703 66.9692 130.078 57.3922C135.923 44.6142 137.203 33.6657 147.053 22.2152C158.408 9.0157 172.413 2.0727 189.553 0.365202Z',
  'M318.663 130.937C353.163 127.32 384.058 152.372 387.648 186.876C391.233 221.379 366.158 252.252 331.648 255.811C297.183 259.366 266.358 234.324 262.773 199.861C259.188 165.398 284.203 134.549 318.663 130.937Z',
] as const;

/** The shared drawing frame of the mark. */
export const CRYSTAL_MARK_VIEW_BOX = '-32 -32 452 450';

type CrystalMarkProps = {
  className?: string;
  solid?: boolean;
  /** Fill a solid mark with the primary pill's dark gradient, not flat ink. */
  shaded?: boolean;
};

/** The primary pill's fill (.hero-primary), top to bottom. */
const SHADE = ['#424245', '#0a0a0d'] as const;

export function CrystalMark({
  className,
  solid = false,
  shaded = false,
}: CrystalMarkProps): JSX.Element {
  const shadeId = useId();
  const fill = solid ? (shaded ? `url(#${shadeId})` : 'currentColor') : 'none';

  return (
    <svg
      aria-hidden='true'
      className={className}
      data-brand-mark='crystal'
      fill={fill}
      focusable='false'
      stroke={solid ? 'none' : 'currentColor'}
      strokeLinecap='round'
      strokeLinejoin='round'
      strokeWidth='32'
      viewBox={CRYSTAL_MARK_VIEW_BOX}
      xmlns='http://www.w3.org/2000/svg'
    >
      {shaded ? (
        <defs>
          <linearGradient id={shadeId} x1='0' x2='0' y1='0' y2='1'>
            <stop offset='0' stopColor={SHADE[0]} />
            <stop offset='1' stopColor={SHADE[1]} />
          </linearGradient>
        </defs>
      ) : null}
      {CRYSTAL_MARK_PATHS.map((d) => (
        <path d={d} key={d.slice(0, 16)} />
      ))}
    </svg>
  );
}
