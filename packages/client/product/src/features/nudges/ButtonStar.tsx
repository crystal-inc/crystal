import { useId } from 'react';
import type { IconProps } from '@repo/ui-kit/icons';

/**
 * The yellow star on the GitHub button: Iconoir's solid star, lit from above as the primary
 * button under it is, which a single icon colour cannot do.
 */
export function ButtonStar({ size = 24, ...props }: IconProps) {
  const gradientId = `${useId()}-light`;
  const fill = `url(#${gradientId})`;
  return (
    <svg
      {...props}
      width={size}
      height={size}
      viewBox='0 0 24 24'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
    >
      <defs>
        <linearGradient
          id={gradientId}
          gradientUnits='userSpaceOnUse'
          x1='0'
          y1='2'
          x2='0'
          y2='22'
        >
          <stop stopColor='var(--star-top)' />
          <stop offset='1' stopColor='var(--star-bottom)' />
        </linearGradient>
      </defs>
      <path
        d='M8.58737 8.23597L11.1849 3.00376C11.5183 2.33208 12.4817 2.33208 12.8151 3.00376L15.4126 8.23597L21.2215 9.08017C21.9668 9.18848 22.2638 10.0994 21.7243 10.6219L17.5217 14.6918L18.5135 20.4414C18.6409 21.1798 17.8614 21.7428 17.1945 21.3941L12 18.678L6.80547 21.3941C6.1386 21.7428 5.35909 21.1798 5.48645 20.4414L6.47825 14.6918L2.27575 10.6219C1.73617 10.0994 2.03322 9.18848 2.77852 9.08017L8.58737 8.23597Z'
        fill={fill}
        stroke={fill}
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );
}

ButtonStar.displayName = 'ButtonStar';
