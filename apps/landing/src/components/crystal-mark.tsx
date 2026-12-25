import { useId, type JSX } from 'react';

/** The two outlines of the mark, its ink filling an 81 × 81 square. */
const MARK_PATHS = [
  'M0 40.5C0 38.478 0.805 36.539 2.235 35.111L35.146 2.233C36.577 0.804 38.518 0 40.544 0C42.57 0 44.512 0.805 45.942 2.233L52.765 9.049C54.195 10.477 55 12.416 55 14.439C55 16.462 54.195 18.4 52.765 19.828L45.942 26.644C44.512 28.073 42.57 28.877 40.544 28.877C37.724 28.877 35.205 27.423 32.838 25.815C30.117 23.966 27.8 22.061 25.293 22.061C23.506 22.061 22.088 23.479 22.088 25.264C22.088 27.771 23.996 30.085 25.847 32.805C27.456 35.169 28.912 37.685 28.912 40.5C28.912 43.315 27.456 45.831 25.847 48.195C23.996 50.915 22.088 53.229 22.088 55.736C22.088 57.521 23.506 58.939 25.293 58.939C27.8 58.939 30.117 57.034 32.838 55.185C35.205 53.577 37.724 52.123 40.544 52.123C42.57 52.123 44.512 52.927 45.942 54.356L52.765 61.172C54.195 62.6 55 64.538 55 66.561C55 68.584 54.195 70.523 52.765 71.951L45.942 78.767C44.512 80.195 42.57 81 40.544 81C38.518 81 36.577 80.196 35.146 78.767L2.235 45.89C0.805 44.461 0 42.522 0 40.5Z',
  'M66.5 25C68.532 25 70.48 25.808 71.916 27.243L78.757 34.084C80.192 35.52 81 37.468 81 39.5C81 41.532 80.192 43.48 78.757 44.916L71.916 51.757C70.48 53.192 68.532 54 66.5 54C64.468 54 62.52 53.192 61.084 51.757L54.243 44.916C52.808 43.48 52 41.532 52 39.5C52 37.468 52.808 35.52 54.243 34.084L61.084 27.243C62.52 25.808 64.468 25 66.5 25Z',
] as const;

type CrystalMarkProps = {
  className?: string;
  /** Fill with the primary pill's dark gradient, not the text colour. */
  shaded?: boolean;
};

/** The primary pill's fill (.hero-primary), top to bottom. */
const SHADE = ['#424245', '#0a0a0d'] as const;

/** The mark, with a little air around its ink. */
export function CrystalMark({
  className,
  shaded = false,
}: CrystalMarkProps): JSX.Element {
  const shadeId = useId();

  return (
    <svg
      aria-hidden='true'
      className={className}
      data-brand-mark='crystal'
      fill={shaded ? `url(#${shadeId})` : 'currentColor'}
      focusable='false'
      viewBox='-6.75 -6.75 94.5 94.5'
      xmlns='http://www.w3.org/2000/svg'
    >
      {shaded ? (
        <defs>
          {/* In the mark's own space, so one gradient spans both outlines. */}
          <linearGradient
            gradientUnits='userSpaceOnUse'
            id={shadeId}
            x1='0'
            x2='0'
            y1='0'
            y2='81'
          >
            <stop offset='0' stopColor={SHADE[0]} />
            <stop offset='1' stopColor={SHADE[1]} />
          </linearGradient>
        </defs>
      ) : null}
      {MARK_PATHS.map((d) => (
        <path d={d} key={d.slice(0, 16)} />
      ))}
    </svg>
  );
}
