/**
 * FontLoader — lazy fetcher that turns a (family, weight, italic) request
 * into a registered CanvasKit Typeface + browser FontFace, on demand.
 *
 * Sits on top of the bundled-font bootstrap: bundled families (the Inter
 * fallback we register at app boot for instant first paint) keep that path,
 * and EVERY other family routes through here. Production hosts construct
 * one loader at boot with the catalog manifest; renderer-side consumers
 * (TextShape, future picker) call `ensureFontLoaded` / `preloadFamily`.
 *
 * Concurrency contract:
 *   - `ensureFontLoaded` for the same (family, weight, italic) coalesces
 *     onto one in-flight promise. No double fetch, no double `registerFont`.
 *   - For `variable: true` entries, a single URL covers every weight in the
 *     family; we register it once at `weight=400, italic=false` (matching
 *     the bundled-Inter convention) and consider every weight resolved.
 *   - For static fonts, one fetch + register per (weight, italic) pair.
 *   - Fetch failures bubble out of the promise AND mark the slot `'failed'`
 *     so subsequent calls don't retry on every recompute tick. Callers can
 *     observe `getLoadState` to surface UI / telemetry.
 *
 * The renderer never imports `fetch` directly through this — the `fetcher`
 * option makes it trivial to swap in a mock for tests, an authenticated
 * fetcher for paid CDNs, or a Service-Worker-backed cache without changing
 * the loader's call sites.
 */
import { registerFont } from '../canvaskit/fontRegistry';
import type { FontManifest, FontManifestEntry } from './manifest';

export type FontLoadState = 'idle' | 'loading' | 'loaded' | 'failed';

export interface FontLoader {
  /**
   * Ensure the binary covering `(family, weight, italic)` has been fetched
   * and registered. Resolves once the matching Skia Typeface is live in the
   * fontRegistry. Rejects on fetch / register failure (and marks the slot
   * `'failed'` so subsequent ticks don't retry-storm).
   *
   * If `family` isn't in the manifest, resolves immediately as a no-op —
   * callers (`TextShape`) should fall back to the bundled font in that case.
   */
  ensureFontLoaded(family: string, weight: number, italic: boolean): Promise<void>;
  /**
   * Pre-warm every (weight, italic) combination known for `family`. Used by
   * the document pre-scan to fan out parallel fetches for everything the
   * doc references before first render.
   */
  preloadFamily(family: string): Promise<void>;
  /** Read the current load state for telemetry / UI / tests. */
  getLoadState(family: string, weight: number, italic: boolean): FontLoadState;
  /**
   * Subscribe to "a new (family, weight, italic) just finished loading".
   * The atlas service uses this to nudge the engine to re-render once the
   * font that was missing in the last paint becomes available.
   */
  onFontLoaded(listener: (family: string, weight: number, italic: boolean) => void): () => void;
  /** Detach all listeners; in-flight fetches keep running but are orphaned. */
  destroy(): void;
}

export interface FontLoaderOptions {
  manifest: FontManifest;
  /** Override the binary-fetch impl (for tests / SSR). Defaults to global fetch → arrayBuffer. */
  fetcher?: (url: string) => Promise<ArrayBuffer>;
  /**
   * Override the CSS-fetch impl for `urlType: 'css-then-binary'` entries
   * (tests / SSR / mocks). Defaults to global fetch → text. The CSS-then-
   * binary path uses this to resolve the Google Fonts CSS endpoint, then
   * routes the extracted binary URL through `fetcher`.
   */
  textFetcher?: (url: string) => Promise<string>;
}

const DEFAULT_FETCHER: (url: string) => Promise<ArrayBuffer> = async (url) => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Font fetch failed: ${url} — HTTP ${res.status}`);
  }
  return res.arrayBuffer();
};

/**
 * Fetch a CSS file (typically a Google Fonts CSS API endpoint) and extract
 * the FIRST `src: url(...)` it declares. Used by the `'css-then-binary'`
 * urlType — Google rotates binary URLs across font versions, so the CSS
 * endpoint is the only stable URL we can hardcode.
 *
 * Returns the raw URL string; the caller fetches it through the same
 * `fetcher` so swap-in test fakes work for both legs.
 */
const DEFAULT_TEXT_FETCHER: (url: string) => Promise<string> = async (url) => {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`CSS fetch failed: ${url} — HTTP ${res.status}`);
  }
  return res.text();
};

// Matches a `url(...)` declaration. Three quote modes captured separately so
// an asymmetric naive `['"]?([^'")]+)['"]?` regex doesn't accept mismatched
// quotes (e.g. `url("foo'bar")` would truncate at the apostrophe). Empty
// `url()` returns nothing matched.
const CSS_URL_PATTERN = /url\(\s*(?:'([^']+)'|"([^"]+)"|([^)\s'"]+))\s*\)/;
// Matches a unicode-range declaration; captures one or more `U+XXXX[-YYYY]`
// fragments via the global flag in the caller's matchAll.
const CSS_RANGE_PATTERN = /unicode-range\s*:\s*([^;]+)/;
const CODEPOINT_PATTERN = /U\+([0-9A-Fa-f]+)/g;
// Strip CSS comments before parsing so a commented-out `@font-face` block or
// a comment containing `unicode-range:` doesn't confuse the block walker.
const CSS_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;

function urlFromMatch(match: RegExpMatchArray | null): string | undefined {
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
}

/**
 * Pick the `src: url(...)` from a Google Fonts CSS response that COVERS basic
 * ASCII. Google's CSS API returns one `@font-face` block per Unicode subset
 * (latin-ext, latin, cyrillic, vietnamese, …), each with its own URL and a
 * `unicode-range`. The block order varies by family but follows no rule we
 * can rely on — picking the first match returns whichever subset Google
 * happened to list first (often latin-ext) and any plain-ASCII text then
 * shapes as tofu because the latin-ext binary doesn't contain U+0041-007A.
 *
 * Strategy: parse each `@font-face` block, find the one whose
 * `unicode-range` includes the LOWEST starting codepoint, and return its
 * URL. Basic ASCII lives at U+0000-007F so the basic-Latin subset always
 * wins. Falls back to the first url() match if no recognizable ranges are
 * present (the response was a single @font-face with no subsetting, common
 * for woff2 variable-axis URLs that aren't unicode-subsetted).
 *
 * Caveat: only one subset gets registered per (family, weight, italic), so
 * non-Latin scripts (Cyrillic, Greek, CJK, …) currently fall through to the
 * bundled fallback. Multi-subset registration would need the fontRegistry
 * to support multiple typefaces per slot — followup work; the basic-Latin
 * path covers ~95% of designer text.
 */
function extractFirstUrl(css: string, sourceUrl: string): string {
  // Strip comments first — a `/* @font-face { ... } */` block would otherwise
  // fool the block walker. CSS comments don't nest, so the lazy match is safe.
  const stripped = css.replace(CSS_COMMENT_PATTERN, '');
  // Split on `@font-face` to get one block per declaration. The leading
  // section before the first `@font-face` is discarded.
  const blocks = stripped.split('@font-face').slice(1);
  let bestUrl: string | null = null;
  let bestStart = Number.POSITIVE_INFINITY;

  for (const block of blocks) {
    const url = urlFromMatch(block.match(CSS_URL_PATTERN));
    if (!url) continue;
    const rangeMatch = block.match(CSS_RANGE_PATTERN);
    if (!rangeMatch) {
      // Unsubsetted face — claims full coverage. Treat as the winner.
      return url;
    }
    const rangeText = rangeMatch[1];
    if (!rangeText) continue;
    let blockMinStart = Number.POSITIVE_INFINITY;
    const codepoints = rangeText.matchAll(CODEPOINT_PATTERN);
    for (const codepointMatch of codepoints) {
      const start = parseInt(codepointMatch[1]!, 16);
      if (start < blockMinStart) blockMinStart = start;
    }
    if (blockMinStart < bestStart) {
      bestStart = blockMinStart;
      bestUrl = url;
    }
  }

  if (bestUrl !== null) return bestUrl;

  // No @font-face blocks parsed cleanly — fall back to the first raw url().
  const fallback = urlFromMatch(stripped.match(CSS_URL_PATTERN));
  if (!fallback) {
    throw new Error(`CSS at ${sourceUrl} contained no src: url(...) declaration`);
  }
  return fallback;
}

/**
 * One `@font-face` block from a Google Fonts CSS response.
 * `subsetLabel` is the comment Google Fonts adds above each block (e.g.
 * `latin`, `latin-ext`, `cyrillic`); falls back to the URL filename when no
 * comment is present.
 */
export interface ParsedSubset {
  url: string;
  unicodeRange: string;
  subsetLabel: string;
}

// Match `/* label */\n@font-face { ... }` pairs — Google Fonts puts the
// subset name in a comment right before each block. Multi-line capture.
const CSS_LABEL_BLOCK_PATTERN = /\/\*\s*([^*]+?)\s*\*\/\s*@font-face\s*\{([\s\S]*?)\}/g;
// Same shape without a preceding comment (some CDNs strip labels).
const CSS_BARE_BLOCK_PATTERN = /@font-face\s*\{([\s\S]*?)\}/g;

/**
 * Parse every `@font-face` block in a CSS response. Returns one entry per
 * declared subset, each with the binary URL, the raw `unicode-range`
 * descriptor (CSS syntax — `U+0000-007F, U+0100-017F`), and a human label
 * if present in a `/* … *​/` comment above the block.
 *
 * Used by the multi-subset registration path to fetch Polish (latin-ext),
 * Cyrillic, etc. subsets and feed each as its own typeface to Skia.
 */
export function extractAllSubsets(css: string): ParsedSubset[] {
  const stripped = css; // labels live in comments — DON'T strip first
  const out: ParsedSubset[] = [];
  const matched = new Set<number>();

  // First pass: labeled blocks (Google Fonts pattern).
  let m: RegExpExecArray | null;
  CSS_LABEL_BLOCK_PATTERN.lastIndex = 0;
  while ((m = CSS_LABEL_BLOCK_PATTERN.exec(stripped)) !== null) {
    const label = (m[1] ?? '').trim();
    const body = m[2] ?? '';
    matched.add(m.index);
    const url = urlFromMatch(body.match(CSS_URL_PATTERN));
    const rangeMatch = body.match(CSS_RANGE_PATTERN);
    if (!url) continue;
    out.push({
      url,
      unicodeRange: (rangeMatch?.[1] ?? 'U+0-10FFFF').trim(),
      subsetLabel: label || labelFromUrl(url),
    });
  }

  // Second pass: bare blocks (no label) — only count ones NOT already matched.
  CSS_BARE_BLOCK_PATTERN.lastIndex = 0;
  while ((m = CSS_BARE_BLOCK_PATTERN.exec(stripped)) !== null) {
    // Skip blocks already captured by the labeled pass (they overlap).
    const blockStart = m.index;
    let overlaps = false;
    for (const labeledStart of matched) {
      if (Math.abs(labeledStart - blockStart) < 1000) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;
    const body = m[1] ?? '';
    const url = urlFromMatch(body.match(CSS_URL_PATTERN));
    const rangeMatch = body.match(CSS_RANGE_PATTERN);
    if (!url) continue;
    out.push({
      url,
      unicodeRange: (rangeMatch?.[1] ?? 'U+0-10FFFF').trim(),
      subsetLabel: labelFromUrl(url),
    });
  }

  return out;
}

/**
 * Fallback subset-label generator: derive a short stable name from the
 * binary URL when the CSS response didn't include a Google-style comment.
 * Hash the URL into a 6-char alphanumeric tag so the same URL gets the
 * same label across calls.
 */
function labelFromUrl(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) | 0;
  return `subset-${(hash >>> 0).toString(36).slice(0, 6)}`;
}

/** Parsed unicode-range — sorted, non-overlapping `[start, end]` pairs. */
export type CodepointRanges = ReadonlyArray<readonly [number, number]>;

const UNICODE_RANGE_TOKEN_PATTERN = /U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f?]+))?/g;

/**
 * Parse a CSS `unicode-range` descriptor into an array of `[start, end]`
 * codepoint pairs. Handles:
 *   - Single codepoint: `U+0041` → `[[0x41, 0x41]]`
 *   - Range: `U+0000-007F` → `[[0, 0x7F]]`
 *   - Wildcard: `U+25??` → `[[0x2500, 0x25FF]]`
 *   - Comma list: `U+0100-017F, U+1E00-1EFF` → both ranges
 *
 * Wildcards expand `?` to `0` (low bound) and `F` (high bound). Empty / no
 * matches returns a single full-Unicode range `[[0, 0x10FFFF]]` (defensive
 * — caller treats this as "full coverage").
 */
export function parseUnicodeRange(rangeText: string): CodepointRanges {
  const out: Array<[number, number]> = [];
  const matches = rangeText.matchAll(UNICODE_RANGE_TOKEN_PATTERN);
  for (const match of matches) {
    const startHex = match[1]!;
    const endHex = match[2];
    const start = parseInt(startHex.replace(/\?/g, '0'), 16);
    const end = endHex
      ? parseInt(endHex.replace(/\?/g, 'F'), 16)
      : startHex.includes('?')
        ? parseInt(startHex.replace(/\?/g, 'F'), 16)
        : start;
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      out.push([start, end]);
    }
  }
  if (out.length === 0) return [[0, 0x10ffff]];
  return out;
}

/** True if `codepoint` is covered by any of the parsed ranges. */
export function rangesCover(ranges: CodepointRanges, codepoint: number): boolean {
  for (const [start, end] of ranges) {
    if (codepoint >= start && codepoint <= end) return true;
  }
  return false;
}

const DEFAULT_WEIGHT = 400;

function keyOf(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

/**
 * For variable-font entries we register the SINGLE binary under one slot
 * (weight=400, italic=false) to match the bundled-Inter convention. The
 * rasterizer instances the requested weight from the `wght` axis at glyph
 * time — see `apps/web/.../bootstrapCanvasKitFonts.ts` for the same shape.
 *
 * That means for variable entries, EVERY (weight, italic) request the
 * caller makes effectively resolves to the same in-flight fetch / same
 * registry slot. We track readiness under the canonical (400, normal) slot
 * AND under every requested slot the caller asks about so `getLoadState`
 * returns 'loaded' for any (Inter, 700, false) lookup once the single
 * binary is registered.
 *
 * For static entries the URL substitution maps `{weight}` and `{style}` to
 * the requested values, and one fetch + register per slot is the norm.
 */
function urlFor(entry: FontManifestEntry, weight: number, italic: boolean): string {
  return entry.urlTemplate
    .replace('{weight}', String(weight))
    .replace('{style}', italic ? 'italic' : 'normal')
    // `{ital}` → 0|1 binary digit, matching the Google Fonts CSS2 API's
    // `ital,wght@{0|1},{weight}` syntax. Kept as a separate token from
    // `{style}` (which is the human word `italic`/`normal`) so static
    // manifest URLs that read like file paths still substitute the way
    // they always did.
    .replace('{ital}', italic ? '1' : '0');
}

export function createFontLoader(opts: FontLoaderOptions): FontLoader {
  const manifestByFamily = new Map<string, FontManifestEntry>();
  for (const entry of opts.manifest.entries) {
    manifestByFamily.set(entry.family, entry);
  }
  const fetcher = opts.fetcher ?? DEFAULT_FETCHER;
  const textFetcher = opts.textFetcher ?? DEFAULT_TEXT_FETCHER;

  // Slot states. Variable fonts share the canonical (400, normal) slot for
  // the actual fetch, but we mirror the resolved state into every caller-
  // requested slot so `getLoadState(family, anyWeight, italic)` is accurate.
  const states = new Map<string, FontLoadState>();
  // In-flight promises keyed by the slot the FETCH is actually targeting
  // (canonical for variable, per-(weight, italic) for static). Coalesces
  // concurrent callers for the same fetch.
  const inFlight = new Map<string, Promise<void>>();

  const listeners = new Set<(family: string, weight: number, italic: boolean) => void>();
  let destroyed = false;

  function setState(family: string, weight: number, italic: boolean, state: FontLoadState): void {
    states.set(keyOf(family, weight, italic), state);
  }

  function getState(family: string, weight: number, italic: boolean): FontLoadState {
    return states.get(keyOf(family, weight, italic)) ?? 'idle';
  }

  function notify(family: string, weight: number, italic: boolean): void {
    for (const listener of listeners) {
      try {
        listener(family, weight, italic);
      } catch (e) {
        // A throwing subscriber must not break sibling subscribers or the
        // loader's resolved state. Log + continue.
        console.warn('[fontLoader] onFontLoaded listener threw', e);
      }
    }
  }

  /**
   * Drive ONE underlying fetch + register. Coalesces concurrent callers
   * onto a single in-flight promise. Returns the canonical slot key so
   * the outer caller can mirror state into request-side slots.
   */
  function startFetch(
    entry: FontManifestEntry,
    canonicalWeight: number,
    canonicalItalic: boolean,
  ): Promise<void> {
    const canonicalKey = keyOf(entry.family, canonicalWeight, canonicalItalic);
    const pending = inFlight.get(canonicalKey);
    if (pending) return pending;

    setState(entry.family, canonicalWeight, canonicalItalic, 'loading');
    const url = urlFor(entry, canonicalWeight, canonicalItalic);
    const work = (async () => {
      try {
        // For `'css-then-binary'` (Google Fonts CSS API), resolve the binary
        // URL by fetching the CSS first and pulling the first `url(...)` out
        // of the response. Variable-font CSS responses declare ONE @font-face
        // with the variable axis info, so the first url() is the right one.
        const binaryUrl =
          entry.urlType === 'css-then-binary'
            ? extractFirstUrl(await textFetcher(url), url)
            : url;
        const buffer = await fetcher(binaryUrl);
        await registerFont(entry.family, buffer, {
          weight: canonicalWeight,
          italic: canonicalItalic,
        });
        setState(entry.family, canonicalWeight, canonicalItalic, 'loaded');
      } catch (err) {
        setState(entry.family, canonicalWeight, canonicalItalic, 'failed');
        throw err;
      } finally {
        inFlight.delete(canonicalKey);
      }
    })();
    inFlight.set(canonicalKey, work);
    return work;
  }

  async function ensureFontLoaded(
    family: string,
    weight: number,
    italic: boolean,
  ): Promise<void> {
    if (destroyed) return;
    const entry = manifestByFamily.get(family);
    if (!entry) {
      // Family unknown to the manifest — caller is expected to fall back
      // to the bundled font. We intentionally do NOT mark a state here so
      // a future manifest reload would still consider the slot fresh.
      return;
    }

    // Italic requested but family has no italic face → resolve as a no-op;
    // `getNearestRegistered` will fall back to the upright face on lookup.
    if (italic && !entry.hasItalic) return;

    // Variable fonts: one binary covers every weight on the family. We
    // register under the canonical (400, italic-as-requested) slot and
    // mark the request slot 'loaded' too so getLoadState is accurate.
    if (entry.variable) {
      const canonicalWeight = DEFAULT_WEIGHT;
      const canonicalItalic = italic;
      const slotKey = keyOf(family, weight, italic);
      const requestState = states.get(slotKey);
      if (requestState === 'loaded') return;
      // Mark the request slot as loading so getLoadState reports progress
      // immediately, even before the underlying fetch promise resolves.
      if (requestState !== 'loading') setState(family, weight, italic, 'loading');
      try {
        await startFetch(entry, canonicalWeight, canonicalItalic);
        if (destroyed) return;
        setState(family, weight, italic, 'loaded');
        notify(family, weight, italic);
      } catch (err) {
        setState(family, weight, italic, 'failed');
        throw err;
      }
      return;
    }

    // Static fonts: fetch + register the specific (weight, italic) pair.
    // If the requested weight isn't in the manifest, snap to the nearest
    // available weight per CSS Fonts L4 (simple absolute-distance pick is
    // sufficient here — the registry's own getNearestRegistered handles
    // the precise selection algorithm at lookup time).
    const targetWeight = nearestWeight(entry.weights, weight);
    const slotKey = keyOf(family, targetWeight, italic);
    const requestState = states.get(slotKey);
    if (requestState === 'loaded') return;
    try {
      await startFetch(entry, targetWeight, italic);
      if (destroyed) return;
      notify(family, targetWeight, italic);
    } catch (err) {
      throw err;
    }
  }

  async function preloadFamily(family: string): Promise<void> {
    if (destroyed) return;
    const entry = manifestByFamily.get(family);
    if (!entry) return;

    if (entry.variable) {
      // One fetch covers all weights. Upright + italic (if present) are
      // separate binaries even for variable fonts (slant axis is rare in
      // practice; the bundled Inter ships as two TTFs).
      const tasks = [ensureFontLoaded(family, DEFAULT_WEIGHT, false)];
      if (entry.hasItalic) tasks.push(ensureFontLoaded(family, DEFAULT_WEIGHT, true));
      await Promise.all(tasks);
      return;
    }

    // Static family — fan out every (weight, italic) combo.
    const tasks: Promise<void>[] = [];
    for (const w of entry.weights) {
      tasks.push(ensureFontLoaded(family, w, false));
      if (entry.hasItalic) tasks.push(ensureFontLoaded(family, w, true));
    }
    await Promise.all(tasks);
  }

  function onFontLoaded(
    listener: (family: string, weight: number, italic: boolean) => void,
  ): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function destroy(): void {
    destroyed = true;
    listeners.clear();
    // Note: in-flight fetches keep running — they own no listener
    // references and will resolve / reject on their own. New ensure /
    // preload calls short-circuit via the `destroyed` guard.
  }

  return {
    ensureFontLoaded,
    preloadFamily,
    getLoadState: getState,
    onFontLoaded,
    destroy,
  };
}

/**
 * Pick the closest weight from the given pool. Tie-break toward lower
 * (matches CSS Fonts L4 for ≤500 targets, which is the common case).
 * The fontRegistry's `getNearestRegistered` runs the full L4 algorithm at
 * lookup time — this is just for selecting which static binary to fetch
 * when the exact requested weight isn't in the manifest.
 */
function nearestWeight(pool: readonly number[], target: number): number {
  if (pool.length === 0) return target;
  let bestWeight = pool[0]!;
  let bestDist = Math.abs(bestWeight - target);
  for (let i = 1; i < pool.length; i++) {
    const w = pool[i]!;
    const d = Math.abs(w - target);
    if (d < bestDist || (d === bestDist && w < bestWeight)) {
      bestWeight = w;
      bestDist = d;
    }
  }
  return bestWeight;
}
