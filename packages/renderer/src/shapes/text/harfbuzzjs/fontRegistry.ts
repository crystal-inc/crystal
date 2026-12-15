import * as hb from 'harfbuzzjs';
import { fontTupleKey as keyOf } from '@repo/engine/nodes';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import {
  buildCanonicalByteArray,
  createCacheScope,
  createCanonicalByteArray,
  inspectFontFace,
  sha256Async,
} from '@repo/shared';
import { loadHarfBuzz } from './loader';
import { isCodepointCoveredByFont } from './coverageCheck';
import { parseCssUnicodeRange } from './unicodeRange';
import { calculateActiveFontCap } from './calculateActiveFontCap';

type DriveResourceBytes = (
  steps: Generator<void, readonly number[], void>,
) => Promise<readonly number[]>;

/**
 * Shared registration of a font binary across two engines:
 *   - the browser FontFace API (`document.fonts`): needed so DOM measurement
 *     and any contenteditable PM overlay use the same metrics as the canvas;
 *   - the harfbuzzjs `Face` + `Font` handles: needed so glyph cmap lookups,
 *     metrics queries, and table access all key off the exact same outlines.
 *
 * Both registrations come from a single ArrayBuffer source so the two engines
 * can't drift. The deterministic SHA-256 hash identifies the exact font bytes:
 * re-registering the same buffer is a no-op, while replacing a family with a
 * different buffer rotates the hash for downstream resource invalidation.
 *
 * Keying: entries are keyed by `(family, weight, italic)`: registering
 * `('Inter', regular)` does NOT replace `('Inter', bold)`. Lookups can ask
 * for a specific weight + italic combo, or use `getNearestRegistered` which
 * applies the CSS Fonts Module Level 4 weight-selection algorithm to find
 * the closest available match within the family.
 */

export interface RegisteredFont {
  family: string;
  weight: number; // 100–900
  italic: boolean;
  hash: string;
  /**
   * harfbuzzjs Face: exposes `upem`, `referenceTable(...)`, `getAxisInfos()`,
   * `collectUnicodes()` etc. Some callers need the face for raw table /
   * metadata access (for example computing upem or walking the cmap).
   */
  face: hb.Face;
  /**
   * harfbuzzjs Font built from `face`: used for codepoint → glyph-id cmap
   * lookups (`font.glyph(unicode)` / `font.nominalGlyph(unicode)`) and glyph
   * extents queries during shaping.
   */
  font: hb.Font;
  fontFace: FontFace; // browser FontFace via document.fonts.add
  buffer: ArrayBuffer; // kept for re-registration on harfbuzzjs reload
  /** Codec-owned immutable bytes of this registration, shared by render requests. */
  readonly resourceBytes: readonly number[];
  prepareResourceBytes(drive: DriveResourceBytes): Promise<readonly number[]>;
  /**
   * Stable identifier for the Unicode subset this binary covers (e.g.
   * `'latin'`, `'latin-ext'`, `'cyrillic'`). When omitted the entry is
   * treated as the family's CANONICAL (full-coverage / un-subsetted)
   * binary: the kind of bundled TTF that ships with the app.
   *
   * Multiple subset entries can coexist under the same `(family, weight,
   * italic)` slot; the shape pipeline picks the typeface whose subset
   * covers each codepoint at shape time.
   */
  subsetTag?: string;
  /**
   * Parsed `unicode-range` from the CSS the binary came from. Used by the
   * shape pipeline to decide which subset's typeface to use for each
   * codepoint. Absent when the binary is canonical (full coverage assumed).
   */
  unicodeRanges?: readonly (readonly [number, number])[];
  /**
   * Default variation-axis values applied when the font face is materialized.
   * Used when one variable-font buffer is registered under multiple
   * (weight, italic) slots, e.g. bundled `InterVariable-Italic.ttf`
   * registered at both (Inter, 400, italic) AND (Inter, 700, italic) so
   * we can lazy-bake italic + bold-italic from one binary. Each slot
   * stores its own axes so shaping and render-core registration use the intended face.
   *
   * Absent (= empty axes) for single-weight registrations.
   */
  defaultAxes?: Readonly<Record<string, number>>;
  /**
   * True when this entry came from a BUNDLED full-coverage binary the app
   * ships locally (e.g. Inter's `InterVariable.ttf`). Read by `isBundledFont`
   * so the subset-load observer skips remote per-subset fetches for the slot:
   * the local binary already covers every real glyph and rare uncovered
   * symbols bake per-char from it via the re-bake observer. Distinct from a
   * canonical-no-range entry: Google fonts register one of those too for
   * their first subset, so that alone can't mark "don't fetch subsets".
   */
  bundled?: boolean;
  /** This logical family is the app's single text fallback family. */
  isFallback?: boolean;
}

export interface RegisterFontOptions {
  /** Clipboard imports may replace only unused slots, unchanged during loading. */
  preserveLiveConsumers?: boolean;
  /** CSS numeric weight (100–900). Defaults to 400. */
  weight?: number;
  /** Whether this binary is the italic face. Defaults to false. */
  italic?: boolean;
  /**
   * Subset identifier (see `RegisteredFont.subsetTag`). When provided,
   * this binary is registered as an additional subset of the slot instead
   * of REPLACING the canonical entry. Multiple subsets per slot coexist
   * and the shape pipeline picks per codepoint.
   */
  subsetTag?: string;
  /**
   * Raw CSS `unicode-range` descriptor for this subset (e.g.
   * `'U+0000-00FF, U+0131'`). Parsed and stored as `unicodeRanges`. Passed
   * to the browser's `FontFace` constructor as `unicodeRange` so DOM-side
   * font matching also routes correctly per codepoint.
   */
  unicodeRange?: string;
  /**
   * Variation-axis values stamped on the registered entry so a single
   * variable-font buffer can serve multiple
   * (weight, italic) slots at the correct weights. See
   * `RegisteredFont.defaultAxes`.
   */
  axes?: Readonly<Record<string, number>>;
  /**
   * Mark this binary as a BUNDLED full-coverage font (whole TTF shipped
   * locally, e.g. Inter). The subset-load observer skips bundled slots;
   * see `RegisteredFont.bundled` / `isBundledFont`.
   */
  bundled?: boolean;
  /** Mark this logical family as the app's single text fallback family. */
  isFallback?: boolean;
}

// Module-level singleton, mirrors the loader's pattern. Process-wide; tests
// must `vi.resetModules()` (or call `clearFontRegistry`) between cases.
//
// Each slot holds an ARRAY of typefaces:
//   - One CANONICAL entry (no `subsetTag`) registered by the bundled-font
//     bootstrap path. This is the "fall back to this if no subset covers
//     the codepoint" face. There may be at most one canonical per slot;
//     re-registering with a different buffer tears the old one down.
//   - Zero or more SUBSET entries (one per `subsetTag`), each carrying a
//     parsed `unicodeRanges`. The shape pipeline picks per codepoint.
//
// Map key shape: `${family}|${weight}|${'italic' | 'normal'}`: engine's
// `fontTupleKey` (imported as `keyOf`).
//
// LRU semantics: `Map` preserves insertion order; `touchSlot(key)` re-
// inserts the slot at the tail so the oldest-touched slot is always the
// first one returned by `keys().next()`. Eviction drops the head slot
// when the size exceeds `getCurrentCap()` (dynamic: grows with the
// active doc's font count up to `HARD_CAP`). Eviction releases the browser
// `FontFace` registration; the harfbuzzjs `Face`/`Font` handles are
// FinalizationRegistry-managed
// so they self-clean once the array reference drops.
const fontCacheScope = createCacheScope();
const registry = fontCacheScope.map<string, RegisteredFont[]>();

/**
 * Multiplier applied to `calculateActiveFontCap()` to retain shaping metadata
 * for a wider working set than the immediately active document.
 */
const BASE_CAP_MULTIPLIER = 2;

/**
 * Headroom over `currentDocFontCount` so the active document's working
 * set isn't evicted by cross-doc shared families (e.g. Inter still in the
 * registry from a previous workspace) sneaking in over the cap. Without
 * this, a doc whose font count exactly matches `baseCap` could lose
 * entries the moment any cross-doc family raises the size by one.
 */
const BUFFER_FOR_CROSS_DOC_SHARED = 10;

/**
 * Absolute ceiling on the registry size. Each slot's source TTF buffer
 * plus the harfbuzzjs `Face`/`Font`/`Blob` triple averages ~300KB; 200
 * slots ≈ 60MB resident memory. Pathological docs that exceed this fall
 * back to LRU eviction of the active working set; `setCurrentDocFontCount`
 * one-shot warns when the doc count crosses the ceiling.
 */
const HARD_CAP = 200;

/**
 * Count of distinct `(family, weight, italic)` tuples referenced by the
 * currently-open document. Set by the host's font bootstrap path BEFORE
 * the parallel `registerFont` fan-out so the dynamic cap (see
 * `getCurrentCap`) already accommodates the doc's working set when the
 * first eviction check fires. Reset to 0 on workspace dispose.
 */
let currentDocFontCount = 0;

/**
 * Set the active document's distinct font count so the registry cap can
 * grow to fit. Caller is `loadDocumentFonts` in the product font
 * bootstrap; it must be called BEFORE the parallel `registerFont` fan-out
 * so the cap is set when the first eviction check fires. Reset to 0 on
 * workspace dispose via the per-workspace `DocObserverHandle.dispose()`.
 *
 * Also one-shot warns when the doc references more fonts than `HARD_CAP`
 * can hold. Those fonts will render with system fallback because the
 * LRU evicts them under load.
 */
export function setCurrentDocFontCount(count: number): void {
  if (count === currentDocFontCount) return;
  currentDocFontCount = count;
  if (count > 0 && count + BUFFER_FOR_CROSS_DOC_SHARED > HARD_CAP) {
    const overflow = count + BUFFER_FOR_CROSS_DOC_SHARED - HARD_CAP;
    console.warn(
      `[fontRegistry] Document references ${count} fonts but the cap is ${HARD_CAP}. ` +
        `Approximately ${overflow} fonts may render with system fallback.`,
    );
  }
}

/**
 * Read the currently-applied dynamic cap. Grows with the active doc's
 * font count (`currentDocFontCount + BUFFER_FOR_CROSS_DOC_SHARED`) but
 * stays above `calculateActiveFontCap() * BASE_CAP_MULTIPLIER` so
 * cross-doc accumulation can fill empty headroom, and below `HARD_CAP`
 * so pathological docs hit a fixed memory ceiling.
 */
export function getCurrentCap(): number {
  const baseCap = calculateActiveFontCap() * BASE_CAP_MULTIPLIER;
  return Math.min(
    HARD_CAP,
    Math.max(baseCap, currentDocFontCount + BUFFER_FOR_CROSS_DOC_SHARED),
  );
}

/**
 * Exported so callers (product font bootstrap, tests) can read the
 * ceiling without re-deriving it.
 */
export const FONT_REGISTRY_HARD_CAP = HARD_CAP;

/**
 * Re-insert a slot at the Map's tail (`Map` preserves insertion order) so
 * the next eviction skips it. No-op when the slot isn't registered.
 */
function touchSlot(key: string): void {
  const entries = registry.get(key);
  if (!entries) return;
  registry.delete(key);
  registry.set(key, entries);
}

/**
 * Drop the oldest slot when the registry exceeds its cap. Removes the
 * browser-side FontFace registrations for each entry; harfbuzzjs handles
 * self-clean via FinalizationRegistry once the array reference drops.
 */
function evictOldestSlot(): void {
  if (registry.size <= getCurrentCap()) return;
  for (const key of registry.keys()) {
    const slot = registry.get(key)!;
    registry.delete(key);
    for (const entry of slot) teardown(entry);
    return;
  }
}

// Idempotency cache for concurrent `registerFont` calls under the same key +
// buffer. Without it, two parallel calls both pass the "exists?" check, both
// await harfbuzzjs construction, and the second overwrites the first: the
// first Face/Font handles are leaked. Keyed by `${mapKey}|${hash}` so a
// same-key / different-buffer pair still races to teardown the existing
// entry once.
const inFlight = fontCacheScope.map<string, Promise<string>>();

const registrationListeners = new Set<(entry: RegisteredFont) => void>();
const liveFontConsumers = new Map<
  (entry: RegisteredFont) => void,
  (entry: RegisteredFont) => boolean
>();

function isFontInUse(entry: RegisteredFont): boolean {
  for (const uses of liveFontConsumers.values()) if (uses(entry)) return true;
  return false;
}

// Registry entries and in-flight identities share one lifecycle generation.
// The listener set deliberately does not: engine subscribers survive a cache
// reset and continue receiving fonts loaded for the next workspace.
fontCacheScope.own(() => {
  for (const entries of registry.values()) {
    for (const entry of entries) teardown(entry);
  }
  currentDocFontCount = 0;
});

/**
 * Subscribe to per-font registration events. Fires AFTER each `registerFont`
 * resolves successfully with the new entry. Consumers use it to push newly
 * available bytes to render-core and wake text layout.
 */
export function onFontRegistered(
  listener: (entry: RegisteredFont) => void,
  usesFont?: (entry: RegisteredFont) => boolean,
): () => void {
  registrationListeners.add(listener);
  if (usesFont) liveFontConsumers.set(listener, usesFont);
  return () => {
    registrationListeners.delete(listener);
    if (usesFont) liveFontConsumers.delete(listener);
  };
}

function compatibleRegistration(
  entry: RegisteredFont,
  hash: string,
  options: RegisterFontOptions,
): boolean {
  if (
    entry.hash !== hash ||
    Boolean(entry.isFallback) !== Boolean(options.isFallback)
  )
    return false;
  if (!options.preserveLiveConsumers) return true;
  const ranges = options.unicodeRange
    ? parseCssUnicodeRange(options.unicodeRange)
    : undefined;
  const axes = (value: Readonly<Record<string, number>> | undefined) =>
    Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    Boolean(entry.bundled) === Boolean(options.bundled) &&
    JSON.stringify(entry.unicodeRanges ?? []) ===
      JSON.stringify(ranges ?? []) &&
    JSON.stringify(axes(entry.defaultAxes)) ===
      JSON.stringify(axes(options.axes))
  );
}

const DEFAULT_WEIGHT = 400;
const DEFAULT_ITALIC = false;
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(
  ArrayBuffer.prototype,
  'byteLength',
)!.get!;

/**
 * One registered face owns one immutable leaf, valid for that admitted binary.
 * Replacement/eviction/clear release registry ownership; consumers may retain
 * the old leaf. No mutable buffer escapes, and conversion releases its raw copy.
 */
function resourceByteReader(input: Uint8Array | undefined) {
  let value: readonly number[] | undefined;
  const remember = (bytes: readonly number[]) => {
    value ??= bytes;
    input = undefined;
    return value;
  };
  return {
    read: () =>
      value ??
      remember(
        createCanonicalByteArray(
          input!,
          NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        ),
      ),
    prepare: async (drive: DriveResourceBytes) =>
      value ??
      remember(
        await drive(
          buildCanonicalByteArray(
            input!,
            NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
          ),
        ),
      ),
  };
}

/**
 * A `wght` value only means something to a binary with a `wght` axis. Callers
 * pass one for every slot (older stored records carry one on static faces
 * too); keeping it on a static entry would publish that face as variable, so
 * it would be reused, and stored, at weights it cannot draw. Other axes are
 * left as given; bytes that are not a readable sfnt keep the caller's axes.
 */
function withDrawableWeightAxis(
  options: RegisterFontOptions,
  bytes: Uint8Array,
): RegisterFontOptions {
  if (options.axes?.wght === undefined) return options;
  const facts = inspectFontFace(bytes);
  if (!facts || facts.weightAxis) return options;
  const { wght: _static, ...axes } = options.axes;
  return {
    ...options,
    axes: Object.keys(axes).length ? axes : undefined,
  };
}

/**
 * Register a font binary under `(family, weight, italic)`.
 *
 * - Returns the deterministic hash for this buffer.
 * - Same `(family, weight, italic, buffer)` already registered → returns the
 *   cached hash, no FontFace re-add and no Face/Font re-build.
 * - Same `(family, weight, italic)`, different buffer → tears down the
 *   previous entry (`document.fonts.delete`) before registering the new one.
 *   The hash rotates so downstream resource keys no longer match stale bytes.
 *   harfbuzzjs Face/Font handles are reclaimed by the
 *   library's FinalizationRegistry; no explicit free is needed.
 * - Different `(family, weight, italic)` triplet → a new entry; existing
 *   entries for the same family but other weights / italic remain intact.
 */
export async function registerFont(
  family: string,
  buffer: ArrayBuffer,
  requested: RegisterFontOptions = {},
): Promise<string> {
  const generation = fontCacheScope.capture();
  // Capture before the first await. Neither the caller's buffer nor the public
  // compatibility buffer on RegisteredFont can change this admitted binary.
  const admitted = new Uint8Array(arrayBufferByteLength.call(buffer));
  admitted.set(new Uint8Array(buffer));
  const options = withDrawableWeightAxis(requested, admitted);
  const weight = options.weight ?? DEFAULT_WEIGHT;
  const italic = options.italic ?? DEFAULT_ITALIC;
  const subsetTag = options.subsetTag;
  const unicodeRange = options.unicodeRange;
  const hash = await sha256Async(admitted);
  // A workspace teardown while hashing retires this registration before it
  // owns browser/HarfBuzz resources.
  if (!fontCacheScope.isCurrent(generation)) return hash;

  const mapKey = keyOf(family, weight, italic);
  // In-flight key distinguishes subset vs canonical so two concurrent
  // ensureFontLoaded calls fetching different subsets don't share one promise.
  const policyKey = options.preserveLiveConsumers
    ? JSON.stringify([
        'conditional',
        options.unicodeRange,
        options.axes,
        options.bundled,
        options.isFallback,
      ])
    : 'replace';
  const inflightKey = `${mapKey}|${subsetTag ?? 'canonical'}|${hash}|${policyKey}`;

  // Fast path: this exact (slot, subsetTag, buffer) already registered.
  const slotEntries = registry.get(mapKey);
  if (slotEntries) {
    if (
      options.preserveLiveConsumers &&
      slotEntries.filter((entry) => entry.subsetTag === subsetTag).length > 1
    )
      throw new Error(`Font slot '${family}' is ambiguous`);
    for (const entry of slotEntries) {
      if (
        entry.subsetTag === subsetTag &&
        compatibleRegistration(entry, hash, options)
      ) {
        return entry.hash;
      }
    }
  }

  // Coalesce concurrent same-key + same-buffer + same-subset registrations.
  const pending = inFlight.get(inflightKey);
  if (pending) return pending;

  const work = (async (): Promise<string> => {
    const current = registry.get(mapKey);
    const observed = current?.find((entry) => entry.subsetTag === subsetTag);
    if (current) {
      // Re-read inside the work fn. Two semantics depending on subsetTag:
      //   - subsetTag UNSET (canonical): there can be only one canonical
      //     per slot. Different-buffer canonical → tear down the old
      //     canonical and re-register. Subset entries stay.
      //   - subsetTag SET: append to the array as an additional subset.
      //     If a subset with the same tag exists, replace it (different
      //     buffer = font version bump).
      // subsetTag === undefined → matches the (single) canonical entry;
      // subsetTag set → matches the same-tag subset. One findIndex covers
      // both cases (when subsetTag is undefined the predicate reduces to
      // `e.subsetTag === undefined`).
      const sameSubsetIdx = current.findIndex((e) => e.subsetTag === subsetTag);
      if (sameSubsetIdx >= 0) {
        const existing = current[sameSubsetIdx]!;
        if (compatibleRegistration(existing, hash, options))
          return existing.hash;
        if (options.preserveLiveConsumers) {
          if (isFontInUse(existing))
            throw new Error(`Font slot '${family}' is in use`);
        } else {
          teardown(existing);
          current.splice(sameSubsetIdx, 1);
        }
      }
    }

    await loadHarfBuzz();
    const registrationBuffer = admitted.slice().buffer;
    const blob = new hb.Blob(registrationBuffer);
    const face = new hb.Face(blob, 0);
    const font = new hb.Font(face);

    // On failure no explicit cleanup is needed: harfbuzzjs handles use
    // FinalizationRegistry, so GC reclaims `face` / `font` / `blob`.
    const browser = await registerBrowserFontFace(
      family,
      registrationBuffer,
      weight,
      italic,
      unicodeRange,
      !options.preserveLiveConsumers,
    );

    const fontFace = browser.fontFace;
    const unicodeRanges = unicodeRange
      ? parseCssUnicodeRange(unicodeRange)
      : undefined;
    const resourceBytes = resourceByteReader(admitted);
    const entry: RegisteredFont = {
      family,
      weight,
      italic,
      hash,
      face,
      font,
      fontFace,
      buffer: registrationBuffer,
      get resourceBytes() {
        return resourceBytes.read();
      },
      prepareResourceBytes: resourceBytes.prepare,
      subsetTag,
      unicodeRanges,
      defaultAxes: options.axes,
      bundled: options.bundled,
      ...(options.isFallback ? { isFallback: true } : {}),
    };
    // `FontFace.load()` is asynchronous. If the owning workspace cleared the
    // cache while it ran, remove the browser registration immediately and do
    // not let stale bytes repopulate the next workspace's registry.
    if (!fontCacheScope.isCurrent(generation)) {
      teardown(entry);
      return hash;
    }
    const arr = registry.get(mapKey);
    if (options.preserveLiveConsumers) {
      if (
        (arr?.filter((existing) => existing.subsetTag === subsetTag).length ??
          0) > 1
      ) {
        teardown(entry);
        throw new Error(`Font slot '${family}' is ambiguous`);
      }
      const published = arr?.find(
        (existing) => existing.subsetTag === subsetTag,
      );
      if (published && compatibleRegistration(published, hash, options)) {
        teardown(entry);
        return published.hash;
      }
      // No await follows this guard. Both normal registrations and live graph
      // changes during loading must be observed before any browser/registry write.
      if (
        published !== observed ||
        (published && isFontInUse(published)) ||
        isFontInUse(entry)
      ) {
        teardown(entry);
        throw new Error(`Font slot '${family}' changed or is in use`);
      }
      // Conditional imports must not evict an unrelated live text face either.
      // Select the existing LRU candidate before any publication; normal callers
      // keep their existing cache policy.
      let evict: string | undefined;
      if (!registry.has(mapKey) && registry.size >= getCurrentCap()) {
        evict = [...registry].find(([, entries]) =>
          entries.every((existing) => !isFontInUse(existing)),
        )?.[0];
        if (evict === undefined) {
          teardown(entry);
          throw new Error('Font cache contains only live consumers');
        }
      }
      try {
        browser.publish();
      } catch (error) {
        teardown(entry);
        throw error;
      }
      if (evict !== undefined) {
        const entries = registry.get(evict)!;
        registry.delete(evict);
        for (const existing of entries) teardown(existing);
      }
      if (published) {
        teardown(published);
        arr!.splice(arr!.indexOf(published), 1);
      }
    }
    if (arr) {
      arr.push(entry);
      // Re-insert at the tail so this slot becomes MRU.
      touchSlot(mapKey);
    } else {
      registry.set(mapKey, [entry]);
    }
    // LRU eviction: cap the slot count so a long picker-hover session
    // doesn't accumulate dozens of ~500KB TTF buffers.
    if (!options.preserveLiveConsumers) evictOldestSlot();
    // Notify resource and layout consumers that a new font is ready.
    for (const listener of registrationListeners) {
      try {
        listener(entry);
      } catch (e) {
        console.warn('fontRegistry registration listener threw', e);
      }
    }
    return hash;
  })();

  inFlight.set(inflightKey, work);
  try {
    return await work;
  } finally {
    if (inFlight.get(inflightKey) === work) inFlight.delete(inflightKey);
  }
}

/**
 * Get every registered typeface for a slot (canonical + all subsets). Used
 * by the shape pipeline to feed each subset's font into the harfbuzzjs font
 * provider so per-codepoint picking can pull from the right binary.
 */
export function getRegisteredAllSubsets(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): readonly RegisteredFont[] {
  const key = keyOf(family, weight, italic);
  const entries = registry.get(key);
  if (!entries) return [];
  touchSlot(key);
  return entries;
}

/**
 * Find the registered subset (within a slot) whose `unicodeRanges` cover
 * `codepoint`. Canonical entries (no `unicodeRanges`) are considered to
 * cover ALL codepoints and act as the final fallback. Returns null when
 * the slot has no entries at all.
 *
 * Returned order of preference: subsets covering the codepoint first
 * (lower-codepoint subsets like `latin` win when multiple match), then the
 * canonical entry. Allows the shape pipeline to ALWAYS get a typeface back
 * when the family is registered, even for uncovered codepoints.
 */
export function getCoveringFont(
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
): RegisteredFont | null {
  const key = keyOf(family, weight, italic);
  const entries = registry.get(key);
  if (!entries || entries.length === 0) return null;
  touchSlot(key);
  // Try entries with explicit unicodeRanges first: first match wins.
  // Canonical entries that were registered with a unicodeRange (e.g. the
  // `latin` subset of a Google Fonts family) ARE checked here so non-ASCII
  // Latin chars covered by latin's range route correctly to the canonical
  // entry instead of falling through.
  for (const entry of entries) {
    if (!entry.unicodeRanges) continue;
    for (const [start, end] of entry.unicodeRanges) {
      if (codepoint >= start && codepoint <= end) return entry;
    }
  }
  // No declared range matched → fall back to the canonical entry (the
  // bundled face with no unicodeRanges, e.g. Inter Variable TTF which
  // covers everything natively). If no such entry exists, return the
  // first entry: caller's glyph will render as notdef but the
  // bookkeeping doesn't break.
  return (
    entries.find((e) => e.subsetTag === undefined && !e.unicodeRanges) ??
    entries[0] ??
    null
  );
}

/**
 * True when ANY registered entry in the slot has `unicodeRanges` covering
 * `codepoint`. Used by the renderer's run segmenter to distinguish "this
 * codepoint is genuinely covered by a loaded subset" from "we fell back
 * to the canonical because nothing matched". A `false` return is the
 * trigger to lazy-fetch the covering subset.
 *
 * Note: a true canonical entry (no `unicodeRanges`: the bundled Inter
 * Variable TTF) is NOT considered covering here, because we can't tell
 * what it actually has glyphs for without probing the typeface. Treat it
 * as "unknown coverage" and let the renderer fall through to system
 * fallbacks for ambiguous cases (CJK on Inter, etc.).
 */
export function isCodepointCovered(
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
): boolean {
  const entries = registry.get(keyOf(family, weight, italic));
  if (!entries) return false;
  for (const entry of entries) {
    if (!entry.unicodeRanges) continue;
    for (const [start, end] of entry.unicodeRanges) {
      if (codepoint >= start && codepoint <= end) return true;
    }
  }
  return false;
}

/**
 * Cmap-truth coverage for a (family, weight, italic) slot: does ANY registered
 * face (canonical + every subset) actually have a real glyph for `codepoint`?
 *
 * This is the same predicate the layout's `coverageSplit` uses
 * (`getRegisteredAllSubsets` + the `isCodepointCoveredByFont` cmap probe), so
 * fallback decisions follow the real cmap rather than declared `unicode-range`
 * metadata.
 *
 * Returns `null` when no face is registered yet OR HarfBuzz hasn't loaded:
 * coverage is unknown. Callers mirror `coverageSplit`'s cold-start rule: treat
 * `null` (and `true`) as "keep on this slot", route to fallback only on a
 * definitive `false`.
 */
export function isCodepointCoveredByCmap(
  family: string,
  weight: number,
  italic: boolean,
  codepoint: number,
): boolean | null {
  const faces = getRegisteredAllSubsets(family, weight, italic);
  if (faces.length === 0) return null;
  let sawUnknown = false;
  for (const face of faces) {
    const covered = isCodepointCoveredByFont(face.font, codepoint);
    if (covered === true) return true;
    if (covered === null) sawUnknown = true;
  }
  return sawUnknown ? null : false;
}

/**
 * True when the slot has a BUNDLED full-coverage entry (registered with
 * `{ bundled: true }`, e.g. Inter's local `InterVariable.ttf`). The
 * subset-load observer uses this to skip remote per-subset fetches: the
 * bundled binary already covers every real glyph and rare uncovered symbols
 * bake per-char from it via the re-bake observer, so fetching a remote
 * subset for a bundled slot is always wasted work.
 */
export function isBundledFont(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): boolean {
  const entries = registry.get(keyOf(family, weight, italic));
  if (!entries) return false;
  return entries.some((e) => e.bundled === true);
}

/**
 * Returns the slot's CANONICAL entry: the bundled / unsubsetted typeface
 * the bootstrap path registered. Subset entries are NOT returned here; use
 * `getRegisteredAllSubsets` or `getCoveringFont` for the per-codepoint
 * shape-pipeline use case.
 */
export function getRegistered(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): RegisteredFont | null {
  const key = keyOf(family, weight, italic);
  const entries = registry.get(key);
  if (!entries || entries.length === 0) return null;
  touchSlot(key);
  return entries.find((e) => e.subsetTag === undefined) ?? entries[0] ?? null;
}

/**
 * Find the closest registered entry for `(family, weight, italic)` using the
 * CSS Fonts Module Level 4 font-matching algorithm:
 *
 *   - Exact `(family, weight, italic)` match wins.
 *   - If `italic` was requested but no italic face exists at that weight,
 *     fall back to the non-italic face at the same weight.
 *   - For weight selection, use the CSS Fonts L4 directional walk:
 *       • target weight ≤ 500: try DOWN to 400, then UP from 401;
 *       • target weight ≥ 600: try UP, then DOWN.
 *     (The 401–499 sub-range still falls back DOWN first per the spec.)
 *   - If no italic face exists for any weight in the family, fall back to a
 *     non-italic face of the same family.
 *
 * Returns null when no entry exists for the family at all.
 */
export function getNearestRegistered(
  family: string,
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): RegisteredFont | null {
  // Exact match first (canonical entry of the slot, falling back to first subset).
  const exact = getRegistered(family, weight, italic);
  if (exact) return exact;

  const sameSlant = getAllRegistered().filter(
    (r) => r.family === family && r.italic === italic,
  );
  if (sameSlant.length > 0) {
    return pickByCssWeightAlgorithm(sameSlant, weight);
  }

  // Italic was requested but none registered: fall back to non-italic of the
  // same family per CSS Fonts L4 ("matching font face" step).
  if (italic) {
    const nonItalic = getAllRegistered().filter(
      (r) => r.family === family && !r.italic,
    );
    if (nonItalic.length > 0) {
      return pickByCssWeightAlgorithm(nonItalic, weight);
    }
  }

  return null;
}

/**
 * Returns ALL registered entries across all slots: canonical and subset.
 * Used by the shape pipeline to build the harfbuzzjs font provider with every
 * available typeface registered (so per-codepoint fallback resolves to
 * the subset whose `unicodeRanges` cover the character).
 */
export function getAllRegistered(): readonly RegisteredFont[] {
  const out: RegisteredFont[] = [];
  for (const entries of registry.values()) {
    for (const entry of entries) out.push(entry);
  }
  return out;
}

/**
 * Resolve the app's one registry-marked text fallback for a requested style.
 * Exact weight/slant wins; the single regular-upright face is the only
 * cross-style fallback. Family policy stays at registration time instead of
 * being repeated by layout and render-core push consumers.
 */
export function getTextFallbackRegistered(
  weight: number = DEFAULT_WEIGHT,
  italic: boolean = DEFAULT_ITALIC,
): RegisteredFont | null {
  const fallbacks = getAllRegistered().filter(
    (entry) => entry.isFallback === true && entry.subsetTag === undefined,
  );
  return (
    fallbacks.find(
      (entry) => entry.weight === weight && entry.italic === italic,
    ) ??
    fallbacks.find(
      (entry) => entry.weight === DEFAULT_WEIGHT && !entry.italic,
    ) ??
    null
  );
}

/**
 * Tear down every registered font. Used by tests and by future
 * "workspace close" hooks. Removes the FontFace from `document.fonts`; the
 * harfbuzzjs Face / Font handles are reclaimed by the library's
 * FinalizationRegistry once references drop, so no explicit free is needed
 * here. Then clears the map.
 */
export function clearFontRegistry(): void {
  fontCacheScope.clear();
}

// ---------- internals ----------

/**
 * CSS Fonts Module Level 4 weight selection within a single family + slant.
 * The pool is assumed non-empty (callers guard).
 *
 *   - target 400 ↔ prefer 400 then 500; else search DOWN from 400 to 100,
 *     then UP from 500 to 900.
 *   - target 500 ↔ prefer 500 then 400; else search DOWN from 400 to 100,
 *     then UP from 500 to 900.
 *   - target ≤ 500 (general): search DOWN to 100, then UP from target+1.
 *   - target ≥ 600: search UP to 900, then DOWN from target-1.
 *
 * We implement this as a sort over `(directionalDistance, fallbackDistance)`
 * tuples; same outcome, simpler code:
 *   - "preferred direction first" → bias the comparator so candidates in the
 *     preferred direction sort before candidates in the wrong direction at
 *     the same absolute distance.
 */
function pickByCssWeightAlgorithm(
  pool: readonly RegisteredFont[],
  target: number,
): RegisteredFont {
  // CSS Fonts L4 special cases for 400 and 500: search the OTHER one first
  // before falling back to the directional walk.
  if (target === DEFAULT_WEIGHT) {
    const w400 = pool.find((r) => r.weight === DEFAULT_WEIGHT);
    if (w400) return w400;
    const w500 = pool.find((r) => r.weight === 500);
    if (w500) return w500;
  } else if (target === 500) {
    const w500 = pool.find((r) => r.weight === 500);
    if (w500) return w500;
    const w400 = pool.find((r) => r.weight === DEFAULT_WEIGHT);
    if (w400) return w400;
  }

  const preferLower = target <= 500;
  // Sort copy so we never mutate the caller's array.
  const sorted = [...pool].sort((a, b) => {
    const aPreferred = preferLower ? a.weight <= target : a.weight >= target;
    const bPreferred = preferLower ? b.weight <= target : b.weight >= target;
    // Candidates in the preferred direction come first.
    if (aPreferred !== bPreferred) return aPreferred ? -1 : 1;
    // Within the same direction, the closest weight wins.
    const da = Math.abs(a.weight - target);
    const db = Math.abs(b.weight - target);
    if (da !== db) return da - db;
    // Final tie-break: lower weights for ≤500 targets, higher for ≥600.
    return preferLower ? a.weight - b.weight : b.weight - a.weight;
  });
  return sorted[0]!;
}

function teardown(entry: RegisteredFont): void {
  try {
    const fonts = (
      globalThis as {
        document?: { fonts?: { delete?: (f: FontFace) => void } };
      }
    ).document?.fonts;
    fonts?.delete?.(entry.fontFace);
  } catch {
    // Browser API absent or threw: non-fatal.
  }
  // harfbuzzjs Face/Font handles use FinalizationRegistry: no explicit
  // `.delete()` exists. The library reclaims native memory once the JS
  // references drop, which happens when the entry is removed from the
  // registry below.
}

async function registerBrowserFontFace(
  family: string,
  buffer: ArrayBuffer,
  weight: number,
  italic: boolean,
  unicodeRange?: string,
  publish = true,
): Promise<{ fontFace: FontFace; publish(): void }> {
  // The browser API isn't available in every test environment: jsdom doesn't
  // implement FontFace by default. Fall back to a stub FontFace so the
  // harfbuzzjs side stays registered. Production code paths run in a real
  // browser where these globals exist.
  const FontFaceCtor = (globalThis as { FontFace?: typeof FontFace }).FontFace;
  const fonts = (
    globalThis as { document?: { fonts?: { add?: (f: FontFace) => void } } }
  ).document?.fonts;
  if (!FontFaceCtor || !fonts || typeof fonts.add !== 'function') {
    return { fontFace: makeStubFontFace(family), publish: () => {} };
  }
  // The browser FontFace API supports per-(family, weight, style) descriptors
  // so DOM measurement can resolve the right face when CSS asks for a given
  // weight. `unicodeRange` adds per-codepoint routing. When multiple
  // subsets are registered under the same family, the browser picks the
  // typeface whose declared range covers each rendered character. Without
  // it, the browser uses the LAST registered face for everything, which
  // means non-Latin chars would tofu after a Cyrillic subset arrives.
  const descriptors: FontFaceDescriptors = {
    weight: String(weight),
    style: italic ? 'italic' : 'normal',
  };
  if (unicodeRange) descriptors.unicodeRange = unicodeRange;
  const fontFace = new FontFaceCtor(family, buffer, descriptors);
  await fontFace.load();
  if (publish) fonts.add(fontFace);
  return {
    fontFace,
    publish: () => {
      fonts.add!(fontFace);
    },
  };
}

function makeStubFontFace(family: string): FontFace {
  // Just enough surface to satisfy `RegisteredFont.fontFace` and the cleanup
  // path. Never touched at runtime when the browser API is present.
  return { family } as unknown as FontFace;
}
