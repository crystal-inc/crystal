/**
 * FontLoader — lazy fetcher that turns a (family, weight, italic) request
 * into a registered harfbuzzjs Font + browser FontFace, on demand.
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
 *   - For single-weight entries, one fetch + register per (weight, italic) pair.
 *   - Fetch failures bubble out of the promise AND mark the slot `'failed'`
 *     so subsequent calls don't retry on every recompute tick. Callers can
 *     observe `getLoadState` to surface UI / telemetry.
 *
 * The renderer never imports `fetch` directly through this — the `fetcher`
 * option makes it trivial to swap in a mock for tests, an authenticated
 * fetcher for paid CDNs, or a Service-Worker-backed cache without changing
 * the loader's call sites.
 */
import axios from 'axios';
import { registerFont } from '../harfbuzzjs/fontRegistry';
import type { FontManifest, FontManifestEntry } from './manifest';
import { classifyCodepointForCjkFallback } from './codepointRanges';
import { loadCachedFontBinary, persistFont, touchFont } from './fontPersistence';

export type FontLoadState = 'idle' | 'loading' | 'loaded' | 'failed';

export interface FontLoader {
  /**
   * Ensure the binary covering `(family, weight, italic)` has been fetched
   * and registered. Resolves once the matching harfbuzzjs Font handle is
   * live in the fontRegistry. Rejects on fetch / register failure (and
   * marks the slot `'failed'` so subsequent ticks don't retry-storm).
   *
   * If `family` isn't in the manifest, resolves immediately as a no-op —
   * callers (`TextShape`) should fall back to the bundled font in that case.
   */
  ensureFontLoaded(family: string, weight: number, italic: boolean): Promise<void>;
  /**
   * Lazy-load the subset whose `unicode-range` covers `codepoint`. Called
   * by the renderer's run segmenter when a non-Latin character appears in
   * a run whose font has cached subset descriptors but hasn't fetched the
   * matching binary yet. Resolves as a no-op when the CSS hasn't been
   * fetched (eager-load runs first via `ensureFontLoaded`) or when no
   * cached subset covers the codepoint (caller falls through to the
   * system fallback chain).
   */
  ensureSubsetForCodepoint(
    family: string,
    weight: number,
    italic: boolean,
    codepoint: number,
  ): Promise<void>;
  /**
   * Lazy-load a system fallback font whose CJK / RTL / etc. subset covers
   * `codepoint`. Routes to a dedicated fallback-only manifest entry that
   * the production app registers via `setFallbackManifest`. No-op when:
   *   - No fallback manifest has been registered
   *   - The codepoint isn't classified for fallback routing
   *   - The covering fallback is already loaded for this codepoint
   *
   * On resolve, the matching subset is registered in the
   * `systemFallbacks` chain so `getCoveringSystemFallback(codepoint)`
   * returns it for subsequent shapes.
   */
  ensureSystemFallbackForCodepoint(codepoint: number): Promise<void>;
  /**
   * Register a host-provided manifest of system-fallback families (Noto
   * Sans JP / SC / KR, etc.). Apps call this once at boot AFTER
   * `createFontLoader` so the lazy-fetch path knows which families to
   * pull from for CJK / RTL codepoints.
   *
   * Separate from the picker manifest because fallback families MUST NOT
   * appear in the user-facing font picker — they're invisible
   * always-available fallbacks.
   */
  setFallbackManifest(manifest: FontManifest): void;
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
   * The SDF prewarm uses this to kick the bake pipeline once the font
   * binary arrives; the engine re-renders when the resulting BitmapFont
   * lands via `onMsdfRegistered`.
   */
  onFontLoaded(listener: (family: string, weight: number, italic: boolean) => void): () => void;
  /** Detach all listeners; in-flight fetches keep running but are orphaned. */
  destroy(): void;
}

export interface FontLoaderOptions {
  manifest: FontManifest;
  /**
   * Override the binary-fetch impl (for tests / SSR). Defaults to axios with
   * `responseType: 'arraybuffer'`. Swappable so tests inject mocks without
   * monkey-patching the axios global.
   */
  fetcher?: (url: string) => Promise<ArrayBuffer>;
  /**
   * Override the CSS-fetch impl for `urlType: 'css-then-binary'` entries
   * (tests / SSR / mocks). Defaults to axios with the default `text/plain`
   * response decoding. The CSS-then-binary path uses this to resolve the
   * fontsource/Google Fonts CSS endpoint, then routes the extracted binary
   * URL through `fetcher`.
   */
  textFetcher?: (url: string) => Promise<string>;
}

// Centralised axios instance so future cross-cutting concerns (retry,
// progress events, auth interceptors, telemetry) attach in one place
// instead of every call site. Kept local to the loader for now — when a
// second consumer (e.g. variable token files from a URL) needs the same
// behavior, lift this to a shared `@repo/shared/http` module.
const fontsHttp = axios.create({
  // 30s ceiling — TTFs are ~150 KB on typical Latin; a 30s wait is a stuck
  // network, not a slow one, and we want to surface that as `'failed'`
  // sooner rather than hanging the SDF prewarm queue.
  timeout: 30_000,
});

const DEFAULT_FETCHER: (url: string) => Promise<ArrayBuffer> = async (url) => {
  const res = await fontsHttp.get<ArrayBuffer>(url, { responseType: 'arraybuffer' });
  return res.data;
};

/**
 * Fetch a CSS file (typically a fontsource / Google Fonts CSS endpoint) and
 * extract the FIRST `src: url(...)` it declares. Used by the
 * `'css-then-binary'` urlType — Google rotates binary URLs across font
 * versions, so the CSS endpoint is the only stable URL we can hardcode.
 *
 * Returns the raw URL string; the caller fetches it through the same
 * `fetcher` so swap-in test fakes work for both legs.
 */
const DEFAULT_TEXT_FETCHER: (url: string) => Promise<string> = async (url) => {
  const res = await fontsHttp.get<string>(url, { responseType: 'text' });
  return res.data;
};

// Matches a `url(...)` declaration. Three quote modes captured separately so
// an asymmetric naive `['"]?([^'")]+)['"]?` regex doesn't accept mismatched
// quotes (e.g. `url("foo'bar")` would truncate at the apostrophe). Empty
// `url()` returns nothing matched.
const CSS_URL_PATTERN = /url\(\s*(?:'([^']+)'|"([^"]+)"|([^)\s'"]+))\s*\)/;
// Matches a unicode-range declaration; captures one or more `U+XXXX[-YYYY]`
// fragments via the global flag in the caller's matchAll.
const CSS_RANGE_PATTERN = /unicode-range\s*:\s*([^;]+)/;

function urlFromMatch(match: RegExpMatchArray | null): string | undefined {
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3];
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

/**
 * Subset of the JSON shape returned by `https://api.fontsource.org/v1/fonts/{id}`.
 * Only the fields we need to enumerate per-subset binary URLs — the API
 * returns many more (version, license, npm metadata, …) we deliberately
 * ignore.
 *
 *   - `subsets`: every Unicode subset the family ships (e.g.
 *     `['latin', 'latin-ext', 'cyrillic', 'vietnamese', 'greek']`).
 *   - `unicodeRange`: per-subset CSS `unicode-range` descriptor — the same
 *     syntax Google Fonts emits in CSS, parseable by `parseUnicodeRange`.
 *     Subsets without a declared range fall back to a full-Unicode default.
 */
export interface FontsourceMeta {
  subsets: readonly string[];
  unicodeRange?: Readonly<Record<string, string>>;
}

/**
 * Convert fontsource API metadata into the same `ParsedSubset[]` shape the
 * Google CSS path produces, so the downstream eager-register and lazy
 * `ensureSubsetForCodepoint` flows treat both sources identically. The
 * `subsetUrlTemplate` is the manifest entry's per-subset binary template
 * — substituted with `{subset}` + `{weight}` + `{style}` here.
 *
 * `unicodeRange` may be missing for some subsets (e.g. fontsource's `math`
 * /`symbols` blocks). Those get a defensive full-Unicode range so they
 * don't get silently dropped by the eager filter — they just won't ever
 * match `ensureSubsetForCodepoint` lookups for codepoints already covered
 * by another subset.
 */
export function buildSubsetsFromFontsourceMeta(
  meta: FontsourceMeta,
  subsetUrlTemplate: string,
  weight: number,
  italic: boolean,
): ParsedSubset[] {
  const out: ParsedSubset[] = [];
  for (const subsetLabel of meta.subsets) {
    const url = subsetUrlTemplate
      .replace('{subset}', subsetLabel)
      .replace('{weight}', String(weight))
      .replace('{style}', italic ? 'italic' : 'normal')
      .replace('{ital}', italic ? '1' : '0');
    const unicodeRange = meta.unicodeRange?.[subsetLabel] ?? 'U+0-10FFFF';
    out.push({ url, unicodeRange, subsetLabel });
  }
  return out;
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
 * Cyrillic, etc. subsets and feed each as its own typeface to harfbuzzjs.
 */
export function extractAllSubsets(css: string): ParsedSubset[] {
  const out: ParsedSubset[] = [];
  // Track the byte ranges of `@font-face { ... }` blocks already captured by
  // the labeled pass. Each entry is `[blockStart, blockEnd)` for the inner
  // `@font-face` block (NOT the whole labeled match, which also covers the
  // preceding comment). The bare-block pass checks whether each bare match
  // starts inside any of these ranges — proper extent overlap instead of
  // a fragile distance heuristic that broke on real-world CSS where a
  // single `unicode-range` list can run beyond 1000 chars.
  const labeledBlockRanges: Array<[number, number]> = [];

  // First pass: labeled blocks (Google Fonts pattern).
  let m: RegExpExecArray | null;
  CSS_LABEL_BLOCK_PATTERN.lastIndex = 0;
  while ((m = CSS_LABEL_BLOCK_PATTERN.exec(css)) !== null) {
    const label = (m[1] ?? '').trim();
    const body = m[2] ?? '';
    // Record the inner `@font-face { ... }` extent. m[0] starts at the
    // comment open `/*`; the inner block lives at the end of m[0]. We
    // compute its start by finding `@font-face` inside m[0] and offsetting
    // from m.index. Falls back to m.index if not found (defensive).
    const blockKeywordOffset = m[0].indexOf('@font-face');
    const blockStart = m.index + (blockKeywordOffset >= 0 ? blockKeywordOffset : 0);
    const blockEnd = m.index + m[0].length;
    labeledBlockRanges.push([blockStart, blockEnd]);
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
  while ((m = CSS_BARE_BLOCK_PATTERN.exec(css)) !== null) {
    // Skip blocks already captured by the labeled pass (proper extent overlap).
    const blockStart = m.index;
    let overlaps = false;
    for (const [labeledStart, labeledEnd] of labeledBlockRanges) {
      if (blockStart >= labeledStart && blockStart < labeledEnd) {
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
 * time.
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

  /**
   * Per-(family, weight, italic) cache of subset descriptors parsed from
   * the family's CSS. Populated by `registerEagerSubsetsFromCss` on first
   * fetch. `ensureSubsetForCodepoint` consults this map to find the URL +
   * unicode-range for a non-eager subset (Cyrillic, Greek, Vietnamese,
   * Thai, CJK chunks, …) and lazy-fetches the matching binary on demand.
   *
   * `loadedLabels` tracks which subsets we've already fetched + registered
   * so re-encountering a codepoint already covered by a loaded subset is
   * a no-op. `inFlightLabels` coalesces concurrent fetches for the same
   * subset URL so two simultaneous Cyrillic characters don't fire two
   * fetches.
   */
  interface DeferredSubsetCache {
    subsets: ParsedSubset[];
    loadedLabels: Set<string>;
    inFlightLabels: Map<string, Promise<void>>;
  }
  const deferredSubsets = new Map<string, DeferredSubsetCache>();

  // ---------- system-fallback (CJK / RTL) state ----------

  /**
   * Host-installed fallback manifest. Lookups index family by CJK script
   * (jp/sc/kr). Set via `setFallbackManifest`; unused (no-op fallback
   * path) when never set.
   */
  let fallbackManifest: FontManifest | null = null;
  /**
   * Per-script CSS cache, mirroring `deferredSubsets`. Set on first CJK
   * codepoint encountered for that script; subsequent codepoints for the
   * same script reuse the parsed subset list.
   */
  interface FallbackCache {
    subsets: ParsedSubset[];
    loadedLabels: Set<string>;
    inFlightLabels: Map<string, Promise<void>>;
  }
  const fallbackCaches = new Map<string, FallbackCache>();
  const fallbackCssInFlight = new Map<string, Promise<void>>();

  /** Map CJK script to the family we expect in `fallbackManifest`. */
  function fallbackFamilyForScript(script: 'jp' | 'kr' | 'cjk'): string | null {
    if (!fallbackManifest) return null;
    // Convention: manifest entries are named `'Noto Sans JP' | 'Noto Sans SC' | 'Noto Sans KR'`.
    // 'cjk' (generic Han ideographs without locale context) routes to SC by default —
    // SC has the broadest Han coverage so it's the safe pick for ambiguous Han codepoints.
    const target =
      script === 'jp'
        ? 'Noto Sans JP'
        : script === 'kr'
          ? 'Noto Sans KR'
          : 'Noto Sans SC';
    return fallbackManifest.entries.find((e) => e.family === target) ? target : null;
  }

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
   * Eager subsets — fetched + registered at first ensureFontLoaded for a
   * family. Covers ~99% of European users (Latin scripts) plus Russian /
   * Ukrainian / Bulgarian / Serbian (Cyrillic) + Modern Greek + Vietnamese.
   * Each subset is small (~10-30KB woff2). Total per font: ~70-100KB.
   * Excluded: Arabic / Hebrew / Thai / Devanagari / CJK — lazy via the
   * existing subsetLoadObserver path. Display fonts often missing Greek;
   * `subsets.filter` against fontsource's reported `meta.subsets` handles
   * that naturally — no 404 storm.
   */
  const EAGER_SUBSETS: readonly string[] = [
    'latin',
    'latin-ext',
    'cyrillic',
    'cyrillic-ext',
    'vietnamese',
    'greek',
    'greek-ext',
  ];

  /**
   * Drive ONE underlying fetch + register. Coalesces concurrent callers
   * onto a single in-flight promise. Returns the canonical slot key so
   * the outer caller can mirror state into request-side slots.
   *
   * For `'css-then-binary'` (Google Fonts CSS API), this now fetches the
   * CSS once, parses ALL declared subsets, and registers each eager subset
   * (latin + latin-ext) as a SEPARATE typeface in the registry. The
   * registry's `getCoveringFont` then routes per-codepoint at shape time —
   * Polish diacritics shape against the latin-ext typeface, basic ASCII
   * shapes against canonical (latin).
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
        // Cache fast path — every remote-fetched slot (whether routed via
        // 'fontsource-api', 'css-then-binary', or plain 'binary') is keyed
        // on (family, weight, italic, subsetTag) in IndexedDB under the
        // `'google'` source tag (the tag name is a historical label baked
        // into existing user caches; semantically it means "from a remote
        // font catalog" as opposed to `'upload'`). A hit means we already
        // have the canonical TTF (the `latin` subset for multi-subset
        // fonts) from a prior session — skip both metadata/CSS fetch AND
        // the binary fetch and register straight from the cached buffer.
        //
        // Multi-subset fonts (`'fontsource-api'`, `'css-then-binary'`)
        // persist the canonical block under `subsetTag: 'latin'`; plain
        // `'binary'` entries persist without a tag.
        //
        // Trade-off: non-latin subsets (Cyrillic, Vietnamese, …) for a
        // cache-hit family are NOT re-registered here, so coverage outside
        // the latin range falls back to `ensureSubsetForCodepoint` on
        // first encounter. Acceptable for the cache-hit fast path — the
        // vast majority of users only ever type Latin, CJK routes through
        // the system fallback chain regardless.
        const isMultiSubset =
          entry.urlType === 'fontsource-api' || entry.urlType === 'css-then-binary';
        const canonicalSubsetTag = isMultiSubset ? 'latin' : undefined;
        const cached = await loadCachedFontBinary(
          entry.family,
          canonicalWeight,
          canonicalItalic,
          'google',
          canonicalSubsetTag,
        );
        if (cached) {
          // Static single-weight binaries don't carry axes. Falling back to
          // `{ wght: canonicalWeight }` is harmless: when the binary lacks a
          // wght axis the hint is ignored; when it has one we instantiate
          // the right weight rather than the font's default.
          await registerFont(entry.family, cached, {
            weight: canonicalWeight,
            italic: canonicalItalic,
            axes: { wght: canonicalWeight },
          });
          // Fire-and-forget — bump LRU position without blocking the caller.
          touchFont(entry.family, canonicalWeight, canonicalItalic, 'google', canonicalSubsetTag);
          setState(entry.family, canonicalWeight, canonicalItalic, 'loaded');
          return;
        }

        if (entry.urlType === 'css-then-binary') {
          await registerEagerSubsetsFromCss(
            entry,
            canonicalWeight,
            canonicalItalic,
            url,
          );
        } else if (entry.urlType === 'fontsource-api') {
          await registerEagerSubsetsFromFontsourceApi(
            entry,
            canonicalWeight,
            canonicalItalic,
            url,
          );
        } else {
          const tFetch = performance.now();
          const buffer = await fetcher(url);
          console.log('[sdf-perf] fontFetch', {
            ms: Math.round(performance.now() - tFetch),
            family: entry.family,
            subsetTag: canonicalSubsetTag,
            bytes: buffer.byteLength,
          });
          // Kick off persistence and registration in parallel. Persist
          // is fire-and-forget — never block first-paint on IDB; register
          // is awaited because the registry handle is what the renderer
          // needs before it can shape this font. If `registerFont` throws,
          // the in-flight persist still completes — we keep the binary
          // cached so the next session can retry register from local
          // bytes instead of refetching the network.
          const axes = { wght: canonicalWeight };
          persistFont({
            family: entry.family,
            weight: canonicalWeight,
            italic: canonicalItalic,
            ttf: buffer,
            lastUsed: Date.now(),
            source: 'google',
            axes,
          });
          await registerFont(entry.family, buffer, {
            weight: canonicalWeight,
            italic: canonicalItalic,
            axes,
          });
        }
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

  /**
   * Fetch + parse the family's CSS, then register every subset whose label
   * is in `EAGER_SUBSETS` in parallel. The `latin` subset registers as
   * CANONICAL (no subsetTag) — that's the back-compat "default Inter face"
   * the rest of the engine queries via `getRegistered`. Other eager subsets
   * register with their label as `subsetTag` and their CSS unicode-range —
   * `getCoveringFont` picks them up per-codepoint at shape time.
   *
   * If the CSS doesn't include any eager subset (rare — e.g. a CJK family
   * has its own subset labels), falls back to registering the FIRST
   * `@font-face` block as canonical so the family at least renders SOMETHING.
   */
  async function registerEagerSubsetsFromCss(
    entry: FontManifestEntry,
    canonicalWeight: number,
    canonicalItalic: boolean,
    cssUrl: string,
  ): Promise<void> {
    const css = await textFetcher(cssUrl);
    const subsets = extractAllSubsets(css);
    if (subsets.length === 0) {
      throw new Error(`CSS at ${cssUrl} contained no @font-face blocks`);
    }
    await registerEagerSubsets(entry, canonicalWeight, canonicalItalic, subsets);
  }

  /**
   * Fontsource-api variant of the multi-subset path. Fetches the JSON
   * metadata endpoint (`/v1/fonts/{id}`), enumerates every subset the
   * family ships from `subsets[] + unicodeRange{}`, synthesises a
   * `ParsedSubset[]` matching the css-then-binary shape, then hands off
   * to the shared `registerEagerSubsets` helper.
   *
   * The fontsource CDN gives stable per-(family, subset, weight, style)
   * binary URLs so the metadata round-trip is the ONLY remote work needed
   * to enumerate coverage — no need to fetch every face's CSS like Google
   * does. One JSON fetch per family, then per-subset binaries on demand.
   *
   * Requires `entry.subsetUrlTemplate` (with `{subset}`, `{weight}`,
   * `{style}` tokens). Throws if absent so misconfigured manifests fail
   * loudly at first-use instead of silently degrading to latin-only.
   */
  async function registerEagerSubsetsFromFontsourceApi(
    entry: FontManifestEntry,
    canonicalWeight: number,
    canonicalItalic: boolean,
    apiUrl: string,
  ): Promise<void> {
    if (!entry.subsetUrlTemplate) {
      throw new Error(
        `[fontLoader] family "${entry.family}" uses urlType 'fontsource-api' but is missing subsetUrlTemplate`,
      );
    }
    const json = await textFetcher(apiUrl);
    let meta: FontsourceMeta;
    try {
      meta = JSON.parse(json) as FontsourceMeta;
    } catch (err) {
      throw new Error(
        `[fontLoader] failed to parse fontsource metadata for "${entry.family}" at ${apiUrl}: ${(err as Error).message}`,
      );
    }
    if (!Array.isArray(meta.subsets) || meta.subsets.length === 0) {
      throw new Error(
        `[fontLoader] fontsource metadata for "${entry.family}" had no subsets`,
      );
    }
    const subsets = buildSubsetsFromFontsourceMeta(
      meta,
      entry.subsetUrlTemplate,
      canonicalWeight,
      canonicalItalic,
    );
    if (subsets.length === 0) {
      throw new Error(
        `[fontLoader] fontsource metadata for "${entry.family}" produced no usable subset entries`,
      );
    }
    await registerEagerSubsets(entry, canonicalWeight, canonicalItalic, subsets);
  }

  /**
   * Shared register-subset routine consumed by BOTH the css-then-binary
   * path and the fontsource-api path. Caches the full subset list for
   * later `ensureSubsetForCodepoint` lookups, then fetches + registers
   * the subset list filtered by `EAGER_SUBSETS` (Latin scripts + Cyrillic
   * + Greek + Vietnamese — see the constant comment). Non-eager subsets
   * (Arabic / Hebrew / Thai / Devanagari / CJK) stay deferred until a
   * codepoint encounter triggers `ensureSubsetForCodepoint`.
   */
  async function registerEagerSubsets(
    entry: FontManifestEntry,
    canonicalWeight: number,
    canonicalItalic: boolean,
    subsets: ParsedSubset[],
  ): Promise<void> {
    // Cache the full parsed subset list for this slot so
    // `ensureSubsetForCodepoint` can lazy-fetch non-eager subsets later
    // (Cyrillic, Greek, Vietnamese, Thai, CJK chunks, …) without
    // re-fetching the metadata.
    const slotKey = keyOf(entry.family, canonicalWeight, canonicalItalic);
    const cache: DeferredSubsetCache = deferredSubsets.get(slotKey) ?? {
      subsets,
      loadedLabels: new Set<string>(),
      inFlightLabels: new Map<string, Promise<void>>(),
    };
    cache.subsets = subsets; // refresh on re-fetch (rare)
    deferredSubsets.set(slotKey, cache);

    const eager = subsets.filter((s) => EAGER_SUBSETS.includes(s.subsetLabel));
    const toRegister = eager.length > 0 ? eager : [subsets[0]!];

    await Promise.all(
      toRegister.map(async (subset) => {
        const tFetch = performance.now();
        const buffer = await fetcher(subset.url);
        console.log('[sdf-perf] fontFetch', {
          ms: Math.round(performance.now() - tFetch),
          family: entry.family,
          subsetTag: subset.subsetLabel,
          bytes: buffer.byteLength,
        });
        // `latin` (and any unsubsetted fallback) registers as CANONICAL —
        // the rest of the engine's `getRegistered` / `getNearestRegistered`
        // path uses the canonical entry. Other subsets register WITH their
        // tag + unicode-range so per-codepoint routing works.
        const isCanonical = subset.subsetLabel === 'latin' || eager.length === 0;
        // Persist every fetched subset under its own subsetTag so warm-cache
        // restarts skip the network for every script the user already has.
        // The in-memory `registerFont` call below keeps no tag on canonical
        // entries so `getRegistered` can find them by `(family, weight, italic)`
        // alone; IDB always stores the subsetLabel so the cache-hit fast path
        // in `startFetch` can re-hydrate by label.
        const axes = { wght: canonicalWeight };
        persistFont({
          family: entry.family,
          weight: canonicalWeight,
          italic: canonicalItalic,
          ttf: buffer,
          lastUsed: Date.now(),
          source: 'google',
          subsetTag: subset.subsetLabel,
          axes,
        });
        await registerFont(entry.family, buffer, {
          weight: canonicalWeight,
          italic: canonicalItalic,
          // Canonical entries register without a `subsetTag` so
          // `getRegistered`/`getNearestRegistered` find them by
          // `(family, weight, italic)` alone, but they DO retain their
          // `unicodeRange` — `getCoveringFont` + `isCodepointCovered` walk
          // that range to tell whether an incoming codepoint is actually
          // covered by the canonical's binary or has fallen through.
          // Without this, every non-ASCII Latin char (è, ñ, …) would
          // trigger spurious uncovered-callback fires from the segmenter.
          subsetTag: isCanonical ? undefined : subset.subsetLabel,
          unicodeRange: subset.unicodeRange,
          axes,
        });
        cache.loadedLabels.add(subset.subsetLabel);
      }),
    );
  }

  /**
   * Lazy-fetch the subset whose `unicode-range` covers `codepoint` for the
   * given slot. Called from the renderer's run segmenter when an
   * uncovered codepoint shows up (e.g. user types Cyrillic 'Я' into a font
   * whose Cyrillic subset hasn't been fetched yet).
   *
   * No-op when:
   *   - The slot has no cached subsets (ensureFontLoaded hasn't run yet —
   *     it WILL run shortly via the engine's missing-font retry path, at
   *     which point the eager subsets land and codepoint coverage may be
   *     resolved without ever hitting this path).
   *   - No cached subset covers the codepoint (the family genuinely
   *     doesn't have this codepoint — caller falls through to the
   *     system fallback chain).
   *   - The covering subset is already loaded.
   *
   * Concurrent calls for the same subset coalesce on `inFlightLabels`. On
   * resolve, listeners registered via `onFontLoaded` fire so the renderer
   * marks the engine dirty and re-shapes the affected runs.
   */
  // Per-slot dedup for the metadata-prime-on-demand path so a burst of
  // uncovered codepoints (typing "żółć" — 4 latin-ext chars) collapses
  // to ONE metadata fetch.
  const primeInFlight = new Map<string, Promise<void>>();

  /**
   * Fetch the manifest entry's subset metadata (CSS or fontsource API)
   * and populate `deferredSubsets[slot]` WITHOUT touching the
   * already-registered canonical face. Used by
   * `ensureSubsetForCodepoint` to recover from the "canonical loaded
   * via IDB cache, deferredSubsets never primed" gap — see the comment
   * inside `ensureSubsetForCodepoint` for the trigger path.
   *
   * No-op for manifest entries that don't carry subset metadata
   * (`urlType: 'binary'`, or family absent from manifest); those slots
   * have no way to enumerate additional subsets and tofu rendering
   * remains the user-visible signal.
   */
  async function primeDeferredSubsetsForSlot(
    family: string,
    weight: number,
    italic: boolean,
  ): Promise<void> {
    const slotKey = keyOf(family, weight, italic);
    if (deferredSubsets.has(slotKey)) return;
    const pending = primeInFlight.get(slotKey);
    if (pending) return pending;
    const entry = manifestByFamily.get(family);
    if (!entry) return;
    if (entry.urlType !== 'fontsource-api' && entry.urlType !== 'css-then-binary') return;

    const work = (async () => {
      try {
        const url = urlFor(entry, weight, italic);
        let subsets: ParsedSubset[];
        if (entry.urlType === 'fontsource-api') {
          if (!entry.subsetUrlTemplate) return;
          const json = await textFetcher(url);
          const meta = JSON.parse(json) as FontsourceMeta;
          if (!Array.isArray(meta.subsets) || meta.subsets.length === 0) return;
          subsets = buildSubsetsFromFontsourceMeta(meta, entry.subsetUrlTemplate, weight, italic);
        } else {
          const css = await textFetcher(url);
          subsets = extractAllSubsets(css);
        }
        if (subsets.length === 0) return;
        // Mark `latin` as already-loaded if the canonical TTF for this
        // slot is already in the registry (which it is, by definition,
        // when we reach this code path — the cache-hit fast path
        // registered it). Otherwise `ensureSubsetForCodepoint` would
        // happily re-fetch it for a basic-ASCII char.
        const loadedLabels = new Set<string>();
        for (const s of subsets) {
          if (s.subsetLabel === 'latin') loadedLabels.add('latin');
        }
        deferredSubsets.set(slotKey, {
          subsets,
          loadedLabels,
          inFlightLabels: new Map<string, Promise<void>>(),
        });
      } catch (err) {
        // Surface but don't throw — failure here is non-fatal; tofu
        // rendering is the user-visible signal.
        console.warn(
          `[fontLoader] failed to prime deferred subsets for ${family} ${weight}${italic ? ' italic' : ''}`,
          err,
        );
      } finally {
        primeInFlight.delete(slotKey);
      }
    })();
    primeInFlight.set(slotKey, work);
    return work;
  }

  async function ensureSubsetForCodepoint(
    family: string,
    weight: number,
    italic: boolean,
    codepoint: number,
  ): Promise<void> {
    if (destroyed) return;
    const slotKey = keyOf(family, weight, italic);
    let cache = deferredSubsets.get(slotKey);
    if (!cache) {
      // Two reasons the cache might be empty:
      //   1. `ensureFontLoaded` hasn't run for this slot yet — common pre-
      //      first-paint, harmless: the engine's font-load retry will run
      //      `ensureFontLoaded`, which populates the cache, and a future
      //      call to this fn will succeed.
      //   2. The slot's canonical TTF arrived from the IDB cache (hot path
      //      in `bootstrapDocumentFonts.loadCachedFonts`) which skips the
      //      manifest entirely — so deferredSubsets stays empty even
      //      though the user can already SEE the latin TTF rendering.
      //      This is the path the subset-load observer hits when a user
      //      types Polish into a previously-cached Roboto: the canonical
      //      latin TTF is registered but the latin-ext subset has never
      //      been enumerated.
      //
      // Fix: try priming deferredSubsets from the manifest entry's
      // urlType (fontsource-api / css-then-binary) on demand. One metadata
      // fetch per slot, dedup'd via in-flight tracking; subsequent calls
      // for sibling codepoints share the same load.
      await primeDeferredSubsetsForSlot(family, weight, italic);
      cache = deferredSubsets.get(slotKey);
      if (!cache) return; // Manifest has no entry, or urlType is plain 'binary' — give up.
    }

    // Find a subset whose unicode-range covers the codepoint.
    let covering: ParsedSubset | null = null;
    for (const subset of cache.subsets) {
      if (cache.loadedLabels.has(subset.subsetLabel)) continue;
      const ranges = parseUnicodeRange(subset.unicodeRange);
      if (rangesCover(ranges, codepoint)) {
        covering = subset;
        break;
      }
    }
    if (!covering) return;

    const subset = covering;
    const inFlightPromise = cache.inFlightLabels.get(subset.subsetLabel);
    if (inFlightPromise) return inFlightPromise;

    const work = (async () => {
      try {
        const tFetch = performance.now();
        const buffer = await fetcher(subset.url);
        console.log('[sdf-perf] fontFetch', {
          ms: Math.round(performance.now() - tFetch),
          family,
          subsetTag: subset.subsetLabel,
          bytes: buffer.byteLength,
        });
        if (destroyed) return;
        await registerFont(family, buffer, {
          weight,
          italic,
          subsetTag: subset.subsetLabel,
          unicodeRange: subset.unicodeRange,
          axes: { wght: weight },
        });
        cache.loadedLabels.add(subset.subsetLabel);
        notify(family, weight, italic);
      } finally {
        cache.inFlightLabels.delete(subset.subsetLabel);
      }
    })();
    cache.inFlightLabels.set(subset.subsetLabel, work);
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
    // available weight per CSS Fonts L4. The registry's getNearestRegistered
    // handles the precise selection algorithm at lookup time.
    //
    // We mirror load state into BOTH the requested slot (what the caller
    // asked about — drives UI/telemetry via `getLoadState`) and the
    // snapped target slot (what actually gets registered). `startFetch`
    // writes the target slot internally; we mirror to the requested slot
    // here so `getLoadState(family, requestedWeight, italic)` stays
    // accurate across the whole loading → loaded/failed lifecycle when
    // the caller asked about a non-canonical weight.
    const targetWeight = nearestWeight(entry.weights, weight);
    const slotKey = keyOf(family, targetWeight, italic);
    const requestState = states.get(slotKey);
    if (requestState === 'loaded') return;
    if (weight !== targetWeight) setState(family, weight, italic, 'loading');
    try {
      await startFetch(entry, targetWeight, italic);
      if (destroyed) return;
      if (weight !== targetWeight) setState(family, weight, italic, 'loaded');
      notify(family, targetWeight, italic);
      // Notify on the requested slot too when it differs from target —
      // SDF prewarm + msdf-registered listeners are keyed by what the
      // caller originally asked for, not the snapped slot. Without this,
      // a subscriber that requested `Lato 200` never wakes up even
      // though Lato 100 (or 300) is now in the registry.
      if (weight !== targetWeight) notify(family, weight, italic);
    } catch (err) {
      if (weight !== targetWeight) setState(family, weight, italic, 'failed');
      throw err;
    }
  }

  /**
   * Lazy-fetch the system-fallback subset whose `unicode-range` covers
   * `codepoint`. Routes through `classifyCodepointForCjkFallback` to pick
   * the right Noto family (Sans JP / SC / KR), fetches its CSS once,
   * caches parsed subsets, then fetches + registers the matching subset
   * binary as a system fallback.
   *
   * No-op when:
   *   - No fallback manifest registered (host hasn't called
   *     `setFallbackManifest`)
   *   - Codepoint isn't classified for CJK fallback (Latin / Cyrillic /
   *     Greek / Vietnamese etc. handled by the per-font subset path)
   *   - Matching family isn't in the fallback manifest
   *   - Covering subset already loaded
   *
   * Subsequent encounters of the same codepoint hit the loaded subset's
   * `systemFallbacks` entry via `getCoveringSystemFallback` — no re-fetch.
   */
  async function ensureSystemFallbackForCodepoint(codepoint: number): Promise<void> {
    if (destroyed || !fallbackManifest) return;
    const script = classifyCodepointForCjkFallback(codepoint);
    if (!script) return;
    const targetFamily = fallbackFamilyForScript(script);
    if (!targetFamily) return;
    const entry = fallbackManifest.entries.find((e) => e.family === targetFamily);
    if (!entry) return;

    // Per-script CSS cache. Use the family name as the key — one shared
    // parse across all weights/italics for now (fallback fonts ship as
    // single-weight in this manifest; weight expansion is follow-up).
    const cacheKey = targetFamily;
    let cache = fallbackCaches.get(cacheKey);
    if (!cache) {
      // Fetch the CSS once for this family; coalesce concurrent calls.
      let pendingCss = fallbackCssInFlight.get(cacheKey);
      if (!pendingCss) {
        pendingCss = (async () => {
          try {
            const metaUrl = urlFor(entry, DEFAULT_WEIGHT, false);
            const raw = await textFetcher(metaUrl);
            // Two metadata formats supported, mirroring the picker path
            // (`primeDeferredSubsetsForSlot`):
            //   - `'fontsource-api'`  → JSON `{ subsets, weights, ... }`
            //   - `'css-then-binary'` → CSS @font-face blocks
            // harfbuzzjs can't decode WOFF2, so production fallbacks should
            // be `'fontsource-api'` (uncompressed TTF from jsdelivr). The
            // CSS branch is kept for self-hosted mirrors that prefer to
            // override via `setFallbackManifest` with a CSS endpoint.
            let parsedSubsets: ParsedSubset[];
            if (entry.urlType === 'fontsource-api') {
              if (!entry.subsetUrlTemplate) {
                throw new Error(
                  `Fallback "${entry.family}" missing subsetUrlTemplate for fontsource-api`,
                );
              }
              const meta = JSON.parse(raw) as FontsourceMeta;
              parsedSubsets = buildSubsetsFromFontsourceMeta(
                meta,
                entry.subsetUrlTemplate,
                DEFAULT_WEIGHT,
                false,
              );
            } else {
              parsedSubsets = extractAllSubsets(raw);
            }
            if (parsedSubsets.length === 0) {
              throw new Error(
                `Fallback metadata at ${metaUrl} produced no subsets for ${targetFamily}`,
              );
            }
            fallbackCaches.set(cacheKey, {
              subsets: parsedSubsets,
              loadedLabels: new Set<string>(),
              inFlightLabels: new Map<string, Promise<void>>(),
            });
          } finally {
            fallbackCssInFlight.delete(cacheKey);
          }
        })();
        fallbackCssInFlight.set(cacheKey, pendingCss);
      }
      await pendingCss;
      cache = fallbackCaches.get(cacheKey);
      if (!cache) return;
    }

    // Find a subset whose unicode-range covers the codepoint.
    let covering: ParsedSubset | null = null;
    for (const subset of cache.subsets) {
      if (cache.loadedLabels.has(subset.subsetLabel)) continue;
      const ranges = parseUnicodeRange(subset.unicodeRange);
      if (rangesCover(ranges, codepoint)) {
        covering = subset;
        break;
      }
    }
    if (!covering) return;
    const subset = covering;

    const inFlightPromise = cache.inFlightLabels.get(subset.subsetLabel);
    if (inFlightPromise) return inFlightPromise;

    const work = (async () => {
      try {
        const tFetch = performance.now();
        const buffer = await fetcher(subset.url);
        console.log('[sdf-perf] fontFetch', {
          ms: Math.round(performance.now() - tFetch),
          family: targetFamily,
          subsetTag: subset.subsetLabel,
          bytes: buffer.byteLength,
        });
        if (destroyed) return;
        await registerFont(targetFamily, buffer, {
          weight: DEFAULT_WEIGHT,
          italic: false,
          subsetTag: subset.subsetLabel,
          unicodeRange: subset.unicodeRange,
          isSystemFallback: true,
        });
        cache.loadedLabels.add(subset.subsetLabel);
        // Notify with the fallback family name — the renderer's
        // markAll-on-font-load triggers a re-recompute that will now find
        // the fallback via `getCoveringSystemFallback`.
        notify(targetFamily, DEFAULT_WEIGHT, false);
      } finally {
        cache.inFlightLabels.delete(subset.subsetLabel);
      }
    })();
    cache.inFlightLabels.set(subset.subsetLabel, work);
    return work;
  }

  function setFallbackManifest(manifest: FontManifest): void {
    fallbackManifest = manifest;
    // Drop any cached parses from a prior manifest so a re-set with
    // different URLs doesn't serve stale subsets.
    fallbackCaches.clear();
    fallbackCssInFlight.clear();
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
    ensureSubsetForCodepoint,
    ensureSystemFallbackForCodepoint,
    setFallbackManifest,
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
