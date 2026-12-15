import type { JSX } from 'react';
import { getCopy } from '../content/i18n';
import type { Locale } from '../i18n/locales';
import type { landingCopy as englishCopy } from '../content/landing-copy';
import { DirectionKeys } from './direction-keys';

type VariantId = (typeof englishCopy.directions.variants)[number]['id'];

/**
 * The keyboard's rows, as Raycast lays its keys out: each key is a span of a
 * 40-column row that starts at the intro's left edge, under it. A key
 * without a variant is a blank cap: they ring the styles (a row over and
 * under them, the first columns, everything past the 30th), so the keyboard
 * fades into the page on blank caps alone.
 */
const ROWS: readonly (readonly (readonly [VariantId | null, number])[])[] = [
  [
    [null, 3],
    [null, 4],
    [null, 6],
    [null, 5],
    [null, 6],
    [null, 5],
    [null, 6],
    [null, 5],
  ],
  [
    [null, 2],
    [null, 5],
    [null, 6],
    ['pill', 6],
    ['ghost', 5],
    ['cobalt', 5],
    [null, 5],
    [null, 6],
  ],
  [
    [null, 4],
    [null, 4],
    [null, 5],
    ['shader', 6],
    ['arrow', 6],
    ['focus', 5],
    [null, 4],
    [null, 6],
  ],
  [
    [null, 2],
    [null, 2],
    ['large', 5],
    ['soft', 5],
    ['mark', 6],
    ['outline', 6],
    [null, 6],
    [null, 8],
  ],
  [
    [null, 4],
    [null, 6],
    [null, 5],
    [null, 7],
    [null, 6],
    [null, 5],
    [null, 7],
  ],
];

/**
 * "Try every direction": the intro, then under it a keyboard
 * whose keys each hold the same button drawn in another style, its legend
 * naming the style. A blank key, clicked, makes up a style of its own.
 */
export function DirectionsSection({ locale }: { locale: Locale }): JSX.Element {
  const landingCopy = getCopy(locale);
  const copy = landingCopy.directions;

  return (
    <section
      aria-labelledby='directions-heading'
      className='directions-section'
      data-section='directions'
      id='directions'
    >
      <header className='section-intro directions-intro'>
        <h2 id='directions-heading'>{copy.title}</h2> <p>{copy.lead}</p>
      </header>
      <DirectionKeys
        button={copy.button}
        generated={copy.generated}
        label={copy.keysLabel}
        rows={ROWS}
        styles={copy.variants}
      />
    </section>
  );
}
