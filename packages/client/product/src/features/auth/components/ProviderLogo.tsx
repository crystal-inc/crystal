import type { ReactElement } from 'react';

/**
 * The 20px provider marks of the design's "Button / Provider" set. Apple and GitHub follow the
 * text colour (black on light, light on dark); Google keeps its own four colours in both themes.
 * A provider without a mark here is named in text by the caller instead.
 */
const PROVIDER_LOGOS: Readonly<Record<string, () => ReactElement>> = {
  apple: () => (
    <svg
      viewBox='0 0 20 20'
      className='size-5'
      aria-hidden='true'
      focusable='false'
    >
      <path
        transform='translate(3 0)'
        fill='currentColor'
        d='M7.43 5.74C6.64 5.74 5.41 4.85 4.13 4.88C2.43 4.9.87 5.87 0 7.39C-1.76 10.45-.46 14.98 1.26 17.46C2.1 18.67 3.1 20.03 4.42 19.99C5.68 19.94 6.17 19.17 7.7 19.17C9.22 19.17 9.66 19.99 11 19.96C12.36 19.94 13.23 18.73 14.06 17.51C15.02 16.11 15.43 14.73 15.45 14.66C15.42 14.65 12.8 13.64 12.77 10.61C12.75 8.08 14.84 6.86 14.93 6.81C13.74 5.07 11.9 4.87 11.27 4.83C9.61 4.7 8.2 5.74 7.43 5.74ZM10.24 3.19C10.94 2.35 11.4 1.16 11.28 0C10.28.04 9.06.67 8.34 1.51C7.69 2.25 7.13 3.47 7.28 4.61C8.39 4.69 9.54 4.03 10.24 3.19Z'
      />
    </svg>
  ),
  github: () => (
    <svg
      viewBox='0 0 20 20'
      className='size-5'
      aria-hidden='true'
      focusable='false'
    >
      <path
        fill='currentColor'
        d='M10 0C4.48 0 0 4.48 0 10C0 14.41 2.86 18.16 6.83 19.48C7.33 19.57 7.52 19.26 7.52 19C7.52 18.77 7.5 18.13 7.5 17.3C4.72 17.9 4.14 15.96 4.14 15.96C3.69 14.81 3.02 14.5 3.02 14.5C2.12 13.88 3.09 13.89 3.09 13.89C4.09 13.96 4.62 14.92 4.62 14.92C5.51 16.44 6.97 16 7.54 15.75C7.63 15.11 7.89 14.66 8.17 14.41C5.95 14.16 3.62 13.3 3.62 9.47C3.62 8.38 4 7.49 4.64 6.79C4.53 6.54 4.2 5.51 4.73 4.14C4.73 4.14 5.57 3.88 7.48 5.17C8.28 4.95 9.13 4.83 9.98 4.83C10.83 4.83 11.68 4.95 12.48 5.17C14.38 3.88 15.22 4.14 15.22 4.14C15.75 5.51 15.42 6.54 15.32 6.79C15.95 7.49 16.34 8.38 16.34 9.47C16.34 13.31 14 14.17 11.78 14.41C12.13 14.71 12.46 15.33 12.46 16.26C12.46 17.59 12.44 18.67 12.44 18.99C12.44 19.25 12.62 19.57 13.13 19.47C17.13 18.16 20 14.41 20 10C20 4.48 15.52 0 10 0Z'
      />
    </svg>
  ),
  google: () => (
    <svg
      viewBox='0 0 20 20'
      className='size-5'
      aria-hidden='true'
      focusable='false'
    >
      <path
        transform='translate(10 8)'
        fill='#4285f4'
        d='M9.57 1.89C9.57 1.24 9.51.6 9.41 0L0 0L0 3.75L5.39 3.75C5.15 4.98 4.44 6.04 3.39 6.74L3.39 9.24L6.6 9.24C8.48 7.5 9.57 4.93 9.57 1.89Z'
      />
      <path
        transform='translate(1 12)'
        fill='#34a853'
        d='M8.92 8.09C11.62 8.09 13.88 7.18 15.53 5.66L12.31 3.16C11.41 3.76 10.27 4.13 8.92 4.13C6.32 4.13 4.1 2.37 3.31 0L0 0L0 2.57C1.64 5.83 5.02 8.09 8.92 8.09Z'
      />
      <path
        transform='translate(0 6)'
        fill='#fbbc05'
        d='M4.39 6.39C4.19 5.79 4.07 5.14 4.07 4.48C4.07 3.82 4.19 3.17 4.39 2.57L4.39 0L1.07 0C.39 1.35 0 2.87 0 4.48C0 6.09.39 7.61 1.07 8.96L4.39 6.39Z'
      />
      <path
        transform='translate(1 0)'
        fill='#ea4335'
        d='M8.92 3.95C10.39 3.95 11.71 4.46 12.75 5.45L15.6 2.6C13.88.99 11.62 0 8.92 0C5.02 0 1.64 2.25 0 5.51L3.31 8.09C4.1 5.72 6.32 3.95 8.92 3.95Z'
      />
    </svg>
  ),
};

export function hasProviderLogo(provider: string): boolean {
  return Object.hasOwn(PROVIDER_LOGOS, provider);
}

export function ProviderLogo({ provider }: { readonly provider: string }) {
  const Logo = PROVIDER_LOGOS[provider];
  return Logo ? <Logo /> : null;
}
