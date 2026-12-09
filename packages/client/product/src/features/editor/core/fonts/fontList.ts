import {
  GOOGLE_FONT_CATALOG,
  GOOGLE_FONT_CATEGORIES,
} from './googleFontCatalog.generated';

export interface FontEntry {
  family: string;
  /** Fontsource id of the family; derived from the family name when absent. */
  id?: string;
  weights: number[];
  category: FontCategory;
  /**
   * Whether this family ships an italic face. Default true; false for
   * upright-only families, so an italic request never fetches a missing
   * face and the registry's slant fallback renders the upright one.
   */
  italicCapable?: boolean;
}

export type FontCategory =
  | 'sans-serif'
  | 'serif'
  | 'monospace'
  | 'display'
  | 'handwriting';

/**
 * Families shown first in the picker, in this order. Everything else in the
 * generated Google Fonts catalog follows; weights, italic availability and
 * category always come from the catalog. The server's agent prompt names
 * these same families (crystal-server `loadable-fonts.ts`).
 */
export const FEATURED_FONT_FAMILIES: readonly string[] = [
  'Inter',
  'Roboto',
  'Open Sans',
  'Montserrat',
  'Lato',
  'Poppins',
  'Nunito',
  'Raleway',
  'Ubuntu',
  'Nunito Sans',
  'Work Sans',
  'Rubik',
  'Karla',
  'Manrope',
  'DM Sans',
  'Outfit',
  'Plus Jakarta Sans',
  'Space Grotesk',
  'Figtree',
  'Archivo',
  'Playfair Display',
  'Merriweather',
  'Lora',
  'PT Serif',
  'Noto Serif',
  'Libre Baskerville',
  'EB Garamond',
  'Crimson Text',
  'DM Serif Display',
  'Cormorant Garamond',
  'Bitter',
  'Fraunces',
  'Fira Code',
  'JetBrains Mono',
  'Source Code Pro',
  'IBM Plex Mono',
  'Roboto Mono',
  'Space Mono',
  'Bebas Neue',
  'Anton',
  'Righteous',
  'Abril Fatface',
  'Lobster',
  'Permanent Marker',
  'Fredoka',
  'Sora',
  'Caveat',
  'Dancing Script',
  'Pacifico',
  'Satisfy',
  'Great Vibes',
  'Kalam',
];

export const FONT_CATEGORIES: { label: string; value: FontCategory }[] = [
  { label: 'Sans-serif', value: 'sans-serif' },
  { label: 'Serif', value: 'serif' },
  { label: 'Monospace', value: 'monospace' },
  { label: 'Display', value: 'display' },
  { label: 'Handwriting', value: 'handwriting' },
];

function catalogEntries(): FontEntry[] {
  return GOOGLE_FONT_CATALOG.map(([family, id, weights, category, italic]) => ({
    family,
    id,
    weights: weights.split(',').map(Number),
    category: GOOGLE_FONT_CATEGORIES[category]!,
    italicCapable: italic === 1,
  }));
}

/**
 * Every family the editor can load: the featured families first, then the
 * rest of the Google Fonts catalog (Fontsource), alphabetically.
 */
export const FONT_LIST: FontEntry[] = (() => {
  const catalog = catalogEntries();
  const byFamily = new Map(catalog.map((font) => [font.family, font]));
  const featured = FEATURED_FONT_FAMILIES.flatMap((family) => {
    const font = byFamily.get(family);
    return font ? [font] : [];
  });
  const shown = new Set(featured.map((font) => font.family));
  return [...featured, ...catalog.filter((font) => !shown.has(font.family))];
})();
