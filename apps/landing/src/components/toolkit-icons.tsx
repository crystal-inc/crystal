import type { JSX } from 'react';

/**
 * The editor's own icons for the toolkit's cards of text: `@repo/ui-kit/icons`
 * as the editor draws them (iconoir-react 7, stroke 1.5, on a 24 grid),
 * copied as their paths. The kit's components build an icon context when
 * they load, which a server component cannot, and the landing would ship the
 * whole set for three; scenes take the editor's pieces at author time the same
 * way. A path's `round` is iconoir's round caps and joins; `join` its round
 * joins alone.
 */
type IconPath = { d: string; round?: true; join?: true };

/** Keyed by the kit's name; its iconoir name in each comment. */
const ICONS = {
  // ViewColumns3
  Columns3: [
    {
      d: 'M9 3H3.6C3.26863 3 3 3.26863 3 3.6V20.4C3 20.7314 3.26863 21 3.6 21H9M9 3V21M9 3H15M9 21H15M15 3H20.4C20.7314 3 21 3.26863 21 3.6V20.4C21 20.7314 20.7314 21 20.4 21H15M15 3V21',
    },
  ],
  // Component
  Component: [
    {
      d: 'M5.21173 15.1113L2.52473 12.4243C2.29041 12.1899 2.29041 11.8101 2.52473 11.5757L5.21173 8.88873C5.44605 8.65442 5.82595 8.65442 6.06026 8.88873L8.74727 11.5757C8.98158 11.8101 8.98158 12.1899 8.74727 12.4243L6.06026 15.1113C5.82595 15.3456 5.44605 15.3456 5.21173 15.1113Z',
    },
    {
      d: 'M11.5757 21.475L8.88874 18.788C8.65443 18.5537 8.65443 18.1738 8.88874 17.9395L11.5757 15.2525C11.8101 15.0182 12.19 15.0182 12.4243 15.2525L15.1113 17.9395C15.3456 18.1738 15.3456 18.5537 15.1113 18.788L12.4243 21.475C12.19 21.7094 11.8101 21.7094 11.5757 21.475Z',
    },
    {
      d: 'M11.5757 8.7475L8.88874 6.06049C8.65443 5.82618 8.65443 5.44628 8.88874 5.21197L11.5757 2.52496C11.8101 2.29065 12.19 2.29065 12.4243 2.52496L15.1113 5.21197C15.3456 5.44628 15.3456 5.82618 15.1113 6.06049L12.4243 8.7475C12.19 8.98181 11.8101 8.98181 11.5757 8.7475Z',
    },
    {
      d: 'M17.9396 15.1113L15.2526 12.4243C15.0183 12.1899 15.0183 11.8101 15.2526 11.5757L17.9396 8.88873C18.174 8.65442 18.5539 8.65442 18.7882 8.88873L21.4752 11.5757C21.7095 11.8101 21.7095 12.1899 21.4752 12.4243L18.7882 15.1113C18.5539 15.3456 18.174 15.3456 17.9396 15.1113Z',
    },
  ],
  // Palette (the kit's ColorsIcon)
  Palette: [
    {
      d: 'M20.5096 9.54C20.4243 9.77932 20.2918 9.99909 20.12 10.1863C19.9483 10.3735 19.7407 10.5244 19.5096 10.63C18.2796 11.1806 17.2346 12.0745 16.5002 13.2045C15.7659 14.3345 15.3733 15.6524 15.3696 17C15.3711 17.4701 15.418 17.9389 15.5096 18.4C15.5707 18.6818 15.5747 18.973 15.5215 19.2564C15.4682 19.5397 15.3588 19.8096 15.1996 20.05C15.0649 20.2604 14.8877 20.4403 14.6793 20.5781C14.4709 20.7158 14.2359 20.8085 13.9896 20.85C13.4554 20.9504 12.9131 21.0006 12.3696 21C11.1638 21.0006 9.97011 20.7588 8.85952 20.2891C7.74893 19.8194 6.74405 19.1314 5.90455 18.2657C5.06506 17.4001 4.40807 16.3747 3.97261 15.2502C3.53714 14.1257 3.33208 12.9252 3.36959 11.72C3.4472 9.47279 4.3586 7.33495 5.92622 5.72296C7.49385 4.11097 9.60542 3.14028 11.8496 3H12.3596C14.0353 3.00042 15.6777 3.46869 17.1017 4.35207C18.5257 5.23544 19.6748 6.49885 20.4196 8C20.6488 8.47498 20.6812 9.02129 20.5096 9.52V9.54Z',
    },
    { d: 'M8 16.01L8.01 15.9989', round: true },
    { d: 'M6 12.01L6.01 11.9989', round: true },
    { d: 'M8 8.01L8.01 7.99889', round: true },
    { d: 'M12 6.01L12.01 5.99889', round: true },
    { d: 'M16 8.01L16.01 7.99889', round: true },
  ],
  // Check
  Check: [{ d: 'M5 13L9 17L19 7', round: true }],
} satisfies Record<string, readonly IconPath[]>;

export type ToolkitIconName = keyof typeof ICONS;

export function ToolkitIcon({
  name,
  size = 18,
}: {
  name: ToolkitIconName;
  size?: number;
}): JSX.Element {
  const paths: readonly IconPath[] = ICONS[name];
  return (
    <svg
      aria-hidden='true'
      fill='none'
      height={size}
      viewBox='0 0 24 24'
      width={size}
    >
      {paths.map(({ d, round, join }) => (
        <path
          d={d}
          key={d}
          stroke='currentColor'
          strokeLinecap={round ? 'round' : undefined}
          strokeLinejoin={round || join ? 'round' : undefined}
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}
