const INTER_CSS_URL = 'https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap';

let _shared: FontResolver | null = null;
export function getSharedInterFontResolver(): FontResolver {
  if (!_shared) _shared = createInterFontResolver();
  return _shared;
}

export type FontResolver = (family: string) => Promise<ArrayBuffer | null>;

/**
 * Build a resolver that fetches the Inter font binary on first request and
 * caches the ArrayBuffer for the lifetime of the page. Returns `null` for
 * any family other than Inter (case-insensitive).
 *
 * Two network calls on first use:
 *   1. GET the Google Fonts CSS, find the `src: url(...ttf|woff2)` field.
 *   2. GET the binary.
 */
export function createInterFontResolver(): FontResolver {
  let cache: ArrayBuffer | null = null;
  let inflight: Promise<ArrayBuffer | null> | null = null;

  return async (family) => {
    if (family.toLowerCase() !== 'inter') return null;
    if (cache) return cache;
    if (inflight) return inflight;

    inflight = (async () => {
      try {
        const cssRes = await fetch(INTER_CSS_URL);
        if (!cssRes.ok) return null;
        const css = await cssRes.text();
        const match = css.match(/url\(([^)]+\.(?:ttf|woff2|woff))\)/);
        if (!match) return null;
        const fontUrl = match[1]!;
        const fontRes = await fetch(fontUrl);
        if (!fontRes.ok) return null;
        cache = await fontRes.arrayBuffer();
        return cache;
      } catch {
        return null;
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  };
}
