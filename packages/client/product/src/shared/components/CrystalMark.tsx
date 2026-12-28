import { useId, type CSSProperties, type SVGProps } from 'react';

/** The mark's two shapes, the angular C and the dot, their ink filling an 81 × 81 box from (0, 0). */
export const CRYSTAL_MARK_PATHS = [
  'M0 40.5C0 38.478 0.805 36.539 2.235 35.111L35.146 2.233C36.577 0.804 38.518 0 40.544 0C42.57 0 44.512 0.805 45.942 2.233L52.765 9.049C54.195 10.477 55 12.416 55 14.439C55 16.462 54.195 18.4 52.765 19.828L45.942 26.644C44.512 28.073 42.57 28.877 40.544 28.877C37.724 28.877 35.205 27.423 32.838 25.815C30.117 23.966 27.8 22.061 25.293 22.061C23.506 22.061 22.088 23.479 22.088 25.264C22.088 27.771 23.996 30.085 25.847 32.805C27.456 35.169 28.912 37.685 28.912 40.5C28.912 43.315 27.456 45.831 25.847 48.195C23.996 50.915 22.088 53.229 22.088 55.736C22.088 57.521 23.506 58.939 25.293 58.939C27.8 58.939 30.117 57.034 32.838 55.185C35.205 53.577 37.724 52.123 40.544 52.123C42.57 52.123 44.512 52.927 45.942 54.356L52.765 61.172C54.195 62.6 55 64.538 55 66.561C55 68.584 54.195 70.523 52.765 71.951L45.942 78.767C44.512 80.195 42.57 81 40.544 81C38.518 81 36.577 80.196 35.146 78.767L2.235 45.89C0.805 44.461 0 42.522 0 40.5Z',
  'M66.5 25C68.532 25 70.48 25.808 71.916 27.243L78.757 34.084C80.192 35.52 81 37.468 81 39.5C81 41.532 80.192 43.48 78.757 44.916L71.916 51.757C70.48 53.192 68.532 54 66.5 54C64.468 54 62.52 53.192 61.084 51.757L54.243 44.916C52.808 43.48 52 41.532 52 39.5C52 37.468 52.808 35.52 54.243 34.084L61.084 27.243C62.52 25.808 64.468 25 66.5 25Z',
] as const;
export const CRYSTAL_MARK_SIZE = { width: 81, height: 81 } as const;

/**
 * The editor's two-part Crystal mark: the angular C and the dot. Always solid:
 * drawn as an outline it stops reading as the logo at icon sizes.
 */
export function CrystalMark(props: Omit<SVGProps<SVGSVGElement>, 'fill'>) {
  return (
    <svg
      {...props}
      viewBox='-6.75 -6.75 94.5 94.5'
      fill='currentColor'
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
 * The mark in the brand's shade, as it stands on crystal.design: one gradient from the top of the
 * mark to its foot, across both shapes. On a dark page it runs from white down to grey.
 */
export function ShadedCrystalMark(
  props: Omit<SVGProps<SVGSVGElement>, 'fill'>,
) {
  const id = useId();
  return (
    <svg
      {...props}
      viewBox='-6.75 -6.75 94.5 94.5'
      fill={`url(#${id})`}
      aria-hidden='true'
      focusable='false'
    >
      <linearGradient
        id={id}
        gradientUnits='userSpaceOnUse'
        x1='0'
        x2='0'
        y1='0'
        y2={CRYSTAL_MARK_SIZE.height}
      >
        <stop
          offset='0'
          className='[stop-color:#424245] dark:[stop-color:#ffffff]'
        />
        <stop
          offset='1'
          className='[stop-color:#0a0a0d] dark:[stop-color:#a8a8ad]'
        />
      </linearGradient>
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

/**
 * The mark cut into the page: a shade a little darker than it, with a faint shadow inside all the
 * way round, barely heavier along the upper edges, and a line of light under the lower ones. Its colours are `--pressed-mark-*`.
 */
export function PressedCrystalMark(
  props: Omit<SVGProps<SVGSVGElement>, 'fill'>,
) {
  const id = useId();
  return (
    <svg
      {...props}
      viewBox='-6.75 -6.75 94.5 94.5'
      aria-hidden='true'
      focusable='false'
    >
      <filter
        id={id}
        x='-10%'
        y='-10%'
        width='120%'
        height='120%'
        colorInterpolationFilters='sRGB'
      >
        <feFlood style={{ floodColor: 'var(--pressed-mark-shadow)' }} />
        <feComposite in2='SourceAlpha' operator='out' />
        <feGaussianBlur stdDeviation='2.6' />
        <feOffset dy='1.2' />
        <feComposite in2='SourceAlpha' operator='in' result='shadow' />
        <feFlood style={{ floodColor: 'var(--pressed-mark-light)' }} />
        <feComposite in2='SourceAlpha' operator='in' />
        <feOffset dy='1' result='light' />
        <feMerge>
          <feMergeNode in='light' />
          <feMergeNode in='SourceGraphic' />
          <feMergeNode in='shadow' />
        </feMerge>
      </filter>
      <g filter={`url(#${id})`} style={{ fill: 'var(--pressed-mark-fill)' }}>
        {CRYSTAL_MARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
