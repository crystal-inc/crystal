import type { ReactNode } from 'react';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import type { StarterKitId } from '../../shared/presets/types';

// External brand marks, bundled locally. Sources and licenses are recorded in
// shared/presets/NOTICE.md. Monochrome marks inherit the panel's theme color.
const PRESET_LOGOS = {
  tailwind: {
    viewBox: '0 0 54 33',
    mark: (
      <path
        fill='#38bdf8'
        fillRule='evenodd'
        clipRule='evenodd'
        d='M27 0c-7.2 0-11.7 3.6-13.5 10.8 2.7-3.6 5.85-4.95 9.45-4.05 2.054.513 3.522 2.004 5.147 3.653C30.744 13.09 33.808 16.2 40.5 16.2c7.2 0 11.7-3.6 13.5-10.8-2.7 3.6-5.85 4.95-9.45 4.05-2.054-.513-3.522-2.004-5.147-3.653C36.756 3.11 33.692 0 27 0zM13.5 16.2C6.3 16.2 1.8 19.8 0 27c2.7-3.6 5.85-4.95 9.45-4.05 2.054.514 3.522 2.004 5.147 3.653C17.244 29.29 20.308 32.4 27 32.4c7.2 0 11.7-3.6 13.5-10.8-2.7 3.6-5.85 4.95-9.45 4.05-2.054-.513-3.522-2.004-5.147-3.653C23.256 19.31 20.192 16.2 13.5 16.2z'
      />
    ),
  },
  radix: {
    viewBox: '0 0 16 24',
    mark: (
      <>
        <path d='M7 23C3.13401 23 0 19.6422 0 15.5C0 11.3578 3.13401 8 7 8V23Z' />
        <path d='M7 0H0V7H7V0Z' />
        <path d='M11.5 7C13.433 7 15 5.433 15 3.5C15 1.567 13.433 0 11.5 0C9.56704 0 8 1.567 8 3.5C8 5.433 9.56704 7 11.5 7Z' />
      </>
    ),
  },
  shadcn: {
    viewBox: '0 0 256 256',
    mark: (
      <g
        fill='none'
        stroke='currentColor'
        strokeLinecap='round'
        strokeLinejoin='round'
        strokeWidth={32}
      >
        <line x1={208} y1={128} x2={128} y2={208} />
        <line x1={192} y1={40} x2={40} y2={192} />
      </g>
    ),
  },
} satisfies Readonly<
  Record<
    Exclude<StarterKitId, 'crystal-basics'>,
    { viewBox: string; mark: ReactNode }
  >
>;

export function TokenPresetLogo({
  presetId,
}: {
  readonly presetId: StarterKitId;
}) {
  if (presetId === 'crystal-basics') {
    return (
      <SelectPoint3d
        aria-hidden='true'
        size={24}
        strokeWidth={1.5}
        className='shrink-0'
      />
    );
  }
  const logo = PRESET_LOGOS[presetId];
  return (
    <svg
      xmlns='http://www.w3.org/2000/svg'
      aria-hidden='true'
      focusable='false'
      className='shrink-0'
      width={24}
      height={24}
      viewBox={logo.viewBox}
      fill='currentColor'
    >
      {logo.mark}
    </svg>
  );
}
