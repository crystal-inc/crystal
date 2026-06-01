export interface FontEntry {
  family: string;
  weights: number[];
  category: FontCategory;
  /**
   * Whether this family ships an italic face on Google Fonts. Default true;
   * set false for display/handwriting fonts that are upright-only (Bebas
   * Neue, Pacifico, …). False here avoids a 404 CSS fetch on italic
   * requests — the font registry's slant fallback then renders the upright
   * face for italic runs.
   */
  italicCapable?: boolean;
}

export type FontCategory = 'sans-serif' | 'serif' | 'monospace' | 'display' | 'handwriting';

export const FONT_LIST: FontEntry[] = [
  // Sans-serif
  { family: 'Inter', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Roboto', weights: [100, 300, 400, 500, 700, 900], category: 'sans-serif' },
  { family: 'Open Sans', weights: [300, 400, 500, 600, 700, 800], category: 'sans-serif' },
  { family: 'Montserrat', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Lato', weights: [100, 300, 400, 700, 900], category: 'sans-serif' },
  { family: 'Poppins', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Nunito', weights: [200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Raleway', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Ubuntu', weights: [300, 400, 500, 700], category: 'sans-serif' },
  { family: 'Nunito Sans', weights: [200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Work Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Rubik', weights: [300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Karla', weights: [200, 300, 400, 500, 600, 700, 800], category: 'sans-serif' },
  { family: 'Manrope', weights: [200, 300, 400, 500, 600, 700, 800], category: 'sans-serif' },
  { family: 'DM Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Outfit', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Plus Jakarta Sans', weights: [200, 300, 400, 500, 600, 700, 800], category: 'sans-serif' },
  { family: 'Space Grotesk', weights: [300, 400, 500, 600, 700], category: 'sans-serif' },
  { family: 'Figtree', weights: [300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Archivo', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif' },
  { family: 'Lexend Deca', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'sans-serif', italicCapable: false },

  // Serif
  { family: 'Playfair Display', weights: [400, 500, 600, 700, 800, 900], category: 'serif' },
  { family: 'Merriweather', weights: [300, 400, 700, 900], category: 'serif' },
  { family: 'Lora', weights: [400, 500, 600, 700], category: 'serif' },
  { family: 'PT Serif', weights: [400, 700], category: 'serif' },
  { family: 'Noto Serif', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'serif' },
  { family: 'Libre Baskerville', weights: [400, 700], category: 'serif' },
  { family: 'EB Garamond', weights: [400, 500, 600, 700, 800], category: 'serif' },
  { family: 'Crimson Text', weights: [400, 600, 700], category: 'serif' },
  { family: 'DM Serif Display', weights: [400], category: 'serif', italicCapable: false },
  { family: 'Cormorant Garamond', weights: [300, 400, 500, 600, 700], category: 'serif' },
  { family: 'Bitter', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'serif' },
  { family: 'Fraunces', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900], category: 'serif' },

  // Monospace
  { family: 'Fira Code', weights: [300, 400, 500, 600, 700], category: 'monospace' },
  { family: 'JetBrains Mono', weights: [100, 200, 300, 400, 500, 600, 700, 800], category: 'monospace' },
  { family: 'Source Code Pro', weights: [200, 300, 400, 500, 600, 700, 800, 900], category: 'monospace' },
  { family: 'IBM Plex Mono', weights: [100, 200, 300, 400, 500, 600, 700], category: 'monospace' },
  { family: 'Roboto Mono', weights: [100, 200, 300, 400, 500, 600, 700], category: 'monospace' },
  { family: 'Space Mono', weights: [400, 700], category: 'monospace' },

  // Display
  { family: 'Bebas Neue', weights: [400], category: 'display', italicCapable: false },
  { family: 'Anton', weights: [400], category: 'display', italicCapable: false },
  { family: 'Righteous', weights: [400], category: 'display', italicCapable: false },
  { family: 'Abril Fatface', weights: [400], category: 'display', italicCapable: false },
  { family: 'Lobster', weights: [400], category: 'display', italicCapable: false },
  { family: 'Permanent Marker', weights: [400], category: 'display', italicCapable: false },
  { family: 'Fredoka', weights: [300, 400, 500, 600, 700], category: 'display' },
  { family: 'Sora', weights: [100, 200, 300, 400, 500, 600, 700, 800], category: 'display' },

  // Handwriting
  { family: 'Caveat', weights: [400, 500, 600, 700], category: 'handwriting' },
  { family: 'Dancing Script', weights: [400, 500, 600, 700], category: 'handwriting' },
  { family: 'Pacifico', weights: [400], category: 'handwriting', italicCapable: false },
  { family: 'Satisfy', weights: [400], category: 'handwriting', italicCapable: false },
  { family: 'Great Vibes', weights: [400], category: 'handwriting', italicCapable: false },
  { family: 'Kalam', weights: [300, 400, 700], category: 'handwriting' },
];

export const FONT_CATEGORIES: { label: string; value: FontCategory }[] = [
  { label: 'Sans-serif', value: 'sans-serif' },
  { label: 'Serif', value: 'serif' },
  { label: 'Monospace', value: 'monospace' },
  { label: 'Display', value: 'display' },
  { label: 'Handwriting', value: 'handwriting' },
];
