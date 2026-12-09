import type { PluginFontName, PluginFonts } from '../session/types';

/**
 * The R5 FONTS capability (layer D, neutral). Wraps a host-injected {@link FontPort}
 * (R5b implements it over crystal's font loader — `loadGoogleFont` + `FONT_LIST` +
 * `awaitFontsReady`) into the plugin-facing {@link PluginFonts} the FIGMA session
 * façade reads off `runtime.fonts` (`figma.loadFontAsync` / `listAvailableFontsAsync`).
 *
 * The port groups styles BY FAMILY (`{ family, styles }[]`) — the shape a font
 * loader naturally exposes; the capability FLATTENS that into figma's per-style
 * `{ family, style }[]`, so `listAvailableFontsAsync()` yields one entry per style.
 *
 * NEUTRAL by construction — no `@repo/*` import.
 */

/** A font family and the styles available under it (the host's grouped shape). */
export interface FontFamilyStyles {
  family: string;
  styles: string[];
}

/** The host port the fonts capability drives (R5b). */
export interface FontPort {
  load(family: string, style: string): Promise<void>;
  list(): Promise<FontFamilyStyles[]>;
  awaitReady(): Promise<void>;
}

/** Build the neutral {@link PluginFonts} over a {@link FontPort}. */
export function createFonts(port: FontPort): PluginFonts {
  return {
    load: (font) => port.load(font.family, font.style),
    async list(): Promise<PluginFontName[]> {
      const families = await port.list();
      return families.flatMap((f) =>
        f.styles.map((style) => ({ family: f.family, style })),
      );
    },
    awaitReady: () => port.awaitReady(),
  };
}
