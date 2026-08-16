/**
 * Push every font face the renderer has loaded into render-core,
 * keyed by the SERIALIZER's wire fontId.
 *
 * THE BUG THIS FIXES. The render-core wasm has its own `FontStore`; until a
 * face's bytes are pushed over the font channel (`register_font`), every text
 * run falls back to the bundled-Inter literal aliases — which a wire span NEVER
 * resolves to (it resolves to `{fontId}-{weight}-{style}`, the numeric scheme).
 * So ALL real document text rendered as fallback. This module is the missing
 * push.
 *
 * THE ONE ALIAS SCHEME (write ↔ register ↔ resolve all agree):
 *   - WRITE   — `DeltaSerializerV2.fontIdFor` assigns a numeric id N per
 *     `(family, weight, italic)` and writes it into every span of that tuple.
 *   - REGISTER— `registerFont(N, faceId, bytes, { weight, italic })` → the Rust
 *     core associates that physical face with the logical alias
 *     `N-{weight}-{style}` (`font_alias`).
 *   - RESOLVE — a wire span carrying `fontId=N` resolves its family to the SAME
 *     `N-{weight}-{style}` alias (`apply_delta_v2.rs::font_alias`).
 * The serializer is the SOURCE OF TRUTH for N — this module asks it via
 * `resolveFontId(family, weight, italic)` so the push and the wire stay in
 * lockstep. The face's `(weight, italic)` MUST match the tuple the id was
 * assigned for (cross-checked below), or a run would resolve to the wrong face.
 *
 * THE BYTES come from the renderer's harfbuzzjs font registry — the SAME TTFs
 * already loaded for HarfBuzz + `document.fonts` (bundled Inter variable TTFs +
 * any fetched Google subsets). We never re-fetch.
 *
 * COVERAGE:
 *   - An initial sweep of `getAllRegistered()` pushes everything already loaded
 *     at install time (bundled Inter's four slots land here once
 *     `bootstrapBundledFonts` has registered them with harfbuzzjs).
 *   - `onFontRegistered` pushes each LATER-loaded face (an intermediate Inter
 *     weight, a non-Inter Google family) the moment its bytes land — covering
 *     the fetched-font-after-first-paint case (the run repaints once the core
 *     dirties the family's tiles on register).
 */
import {
  onFontRegistered,
  getAllRegistered,
  type RegisteredFont,
} from '@repo/renderer';
import type { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import type { LoadedRenderCore } from '@/features/editor/core/render-core/loadRenderCore';

/** The render-core surface this module needs (subset of `LoadedRenderCore`). */
type FontPushTarget = Pick<LoadedRenderCore, 'registerFont'>;

/** The serializer surface this module needs — the wire-id source of truth. */
type FontIdSource = Pick<DeltaSerializerV2, 'resolveFontId' | 'resolveFontFaceId'>;

/**
 * Push one registered face's bytes into render-core under two serializer-owned
 * identities. `familyId` is the logical `(family, weight, italic)` tuple carried
 * by wire spans; `faceId` identifies the canonical binary or one unicode subset
 * implementing that family. Keeping those identities separate lets render-core
 * retain every physical subset and resolve missing glyphs through the family's
 * face chain without making network completion order observable.
 */
function pushFace(
  core: FontPushTarget,
  fontIds: FontIdSource,
  entry: RegisteredFont,
): void {
  const familyId = fontIds.resolveFontId(entry.family, entry.weight, entry.italic);
  const faceId = fontIds.resolveFontFaceId(
    entry.family,
    entry.weight,
    entry.italic,
    entry.subsetTag,
  );
  core.registerFont(familyId, faceId, new Uint8Array(entry.buffer), {
    weight: entry.weight,
    italic: entry.italic,
    // INTER is the curated per-character fallback (the same single-family
    // chain the TS layout path uses via resolveFallbackFont): render-core's
    // style.rs appends every `is_fallback` alias to each run's family list,
    // so Skia falls back PER GLYPH to Inter when the run's own family lacks a
    // codepoint — without this flag the chain is empty and the glyph is tofu.
    isFallback: entry.family === 'Inter',
  });
}

/**
 * Wire the font push for one render-core instance + serializer. Pushes every
 * already-loaded face now, then keeps pushing as new faces load. Returns a
 * disposer that detaches the `onFontRegistered` listener (call on teardown /
 * page switch when the serializer is retired).
 *
 * IDEMPOTENT PUSHES: a face that registers with harfbuzzjs more than once (or
 * is already in the initial sweep AND fires `onFontRegistered`) pushes twice;
 * `register_font` replaces in place, so a duplicate is a no-op beyond the
 * cheap re-decode. We don't dedupe here — correctness over micro-optimization.
 */
export function installRenderCoreFontPush(
  core: FontPushTarget,
  serializer: FontIdSource,
): () => void {
  // Initial sweep — everything already loaded (bundled Inter once its
  // harfbuzzjs registration has run).
  for (const entry of getAllRegistered()) {
    pushFace(core, serializer, entry);
  }
  // Future loads — fetched Google fonts, intermediate Inter weights, any
  // subset that lands after install.
  return onFontRegistered((entry) => pushFace(core, serializer, entry));
}
