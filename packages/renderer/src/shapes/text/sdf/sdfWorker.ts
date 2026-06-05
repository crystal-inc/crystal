/// <reference lib="webworker" />

/**
 * SDF worker entry point — msdfgen-wasm baking + harfbuzzjs path extraction.
 *
 * Two cooperating WASM modules in the worker:
 *   - **msdfgen-wasm** does the actual SDF baking (wraps the upstream
 *     Chlumsky msdfgen — true multi-channel MSDF via FreeType, plus the
 *     overlap-fix preprocess from upstream). Bakes one glyph at a time at
 *     variable-rect dimensions.
 *   - **harfbuzzjs** extracts each glyph's outline as an SVG path string.
 *     msdfgen-wasm does NOT expose glyph outline paths — it only emits the
 *     pre-rasterized SDF tile. The vector-stroke pipeline (PIXI.Graphics in
 *     `buildStrokeGraphics`) renders text strokes by stroking each glyph's
 *     outline; without paths, every glyph silently renders nothing.
 *
 * Why two libraries: msdfgen-wasm is purpose-built for high-quality MSDF
 * baking via FreeType. harfbuzzjs ships in the worker alongside it (the same
 * font binary is loaded into both so cmap lookups match) so the worker can
 * extract glyph outline paths in the same pass — keeping SDF quality and
 * path-based stroke rendering in one place.
 *
 * Message protocol:
 *   - `init-wasm` (one-shot at boot): main thread fetches the msdfgen WASM
 *     via Vite's `?url` import + fetch and transfers the bytes to the
 *     worker. The worker caches them; the first `generate` request
 *     lazily instantiates the Msdfgen module. (harfbuzzjs auto-initializes
 *     on its first import — no separate init payload needed.)
 *   - `generate`: per-font batched bake request. The worker loads the
 *     supplied TTF into BOTH msdfgen and harfbuzzjs, then iterates
 *     `codepoints[i]` to produce parallel SDF + path arrays.
 *
 * Variable-rect output:
 *   Each glyph's bitmap is `width × height × 4` bytes (RGBA8), where
 *   `width` and `height` are msdfgen's inked-region-plus-pxRange/2-padding
 *   dimensions — NOT fixed `sdfSize × sdfSize` tiles. The metrics arrays
 *   carry per-glyph dimensions for variable-rect atlas packing downstream.
 */

import * as hb from 'harfbuzzjs';
import { createMsdfgenHost, type FontHandle, type MsdfgenHost } from './msdfgenHost';
import { decideFontCache } from './sdfFontCacheDecision';
import type {
  HostToWorker,
  SdfFontMetrics,
  SdfGenError,
  SdfGenRequest,
  SdfGenResponse,
  SdfGlyphMetrics,
} from './workerMessages';

declare const self: DedicatedWorkerGlobalScope;

let cachedWasmBytes: ArrayBuffer | null = null;
let cachedHost: Promise<MsdfgenHost> | null = null;

// Announce readiness to the host as soon as `self.onmessage` is registered
// below. The handshake replaces the previous fire-and-forget `init-wasm`
// post — without it, the host's WASM-init message could race the worker's
// ESM module load and be silently dropped under some browser/bundler combos
// (Vite dev + Chromium ESM workers + transferable buffers).
//
// Posted from inside `queueMicrotask` so it lands AFTER the `self.onmessage
// = ...` assignment further down — guarantees the worker's own onmessage
// is wired before the host could possibly start its handshake reply.
queueMicrotask(() => {
  self.postMessage({ type: 'worker-ready' });
});

function getMsdfgenHost(): Promise<MsdfgenHost> {
  if (cachedHost) return cachedHost;
  if (!cachedWasmBytes) {
    return Promise.reject(
      new Error(
        'SDF worker: msdfgen WASM not loaded — main thread must send init-wasm before generate',
      ),
    );
  }
  cachedHost = createMsdfgenHost(cachedWasmBytes);
  return cachedHost;
}

/**
 * One loaded font, cached across consecutive `generate` calls for the same
 * `fontKey`. Single entry by design: msdfgen holds ONE font module-globally
 * (`loadFont` cycles it), so a multi-entry cache would alias. Reusing the
 * handles for back-to-back bakes of the same font (a typing burst) skips
 * re-parsing the TTF in both libraries.
 */
interface CachedFont {
  fontKey: string;
  handle: FontHandle;
  hbBlob: hb.Blob;
  hbFace: hb.Face;
  hbFont: hb.Font;
  /** Union of codepoints loaded into msdfgen's charset so far. */
  loadedCps: Set<number>;
}
let cachedFont: CachedFont | null = null;

// Serial processing chain. Only ONE bake runs at a time per worker, which is
// mandatory because msdfgen holds a single font module-globally: two
// interleaved generates would clobber each other's loaded font at the
// `await loadFont` point. Each link catches internally so one request's
// failure can't break the chain for the next.
let processingChain: Promise<void> = Promise.resolve();

self.onmessage = (ev: MessageEvent<HostToWorker>): void => {
  const msg = ev.data;
  if (msg.type === 'init-wasm') {
    cachedWasmBytes = msg.bytes;
    // Ack the host so its `wasmReady` gate resolves and queued `generate`
    // posts can flow. Without this, the host would have to guess when the
    // worker has the bytes (and racing this guess is exactly what produced
    // the original "msdfgen WASM not loaded" production bug).
    self.postMessage({ type: 'init-wasm-ack' });
    return;
  }
  if (msg.type !== 'generate') return;

  // Serialize bakes: append to the chain instead of firing concurrently.
  // `handleGenerate` always resolves (it posts the error itself), so a
  // failing request never breaks the chain for the requests behind it.
  processingChain = processingChain.then(() => handleGenerate(msg));
};

// Run one generate to completion and post its response or error. Always
// resolves so the serial chain survives a single request's failure.
async function handleGenerate(req: SdfGenRequest): Promise<void> {
  try {
    const response = await generate(req);
    self.postMessage(response, [
      response.sdfBitmaps,
      response.offsets.buffer as ArrayBuffer,
    ]);
  } catch (err: unknown) {
    const errMsg: SdfGenError = {
      type: 'error',
      requestId: req.requestId,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
}

async function generate(req: SdfGenRequest): Promise<SdfGenResponse> {
  if (req.codepoints.length !== req.glyphIds.length) {
    throw new Error(
      `sdfWorker: codepoints/glyphIds length mismatch (${req.codepoints.length} vs ${req.glyphIds.length})`,
    );
  }

  const host = await getMsdfgenHost();

  // Resolve the font handles from the 1-entry cache. The pure
  // `decideFontCache` picks the action; we apply it here against the WASM
  // handles. NOTE: `req.fontBuffer` is still transferred per call (the caller
  // slices a copy), but on a 'reuse'/'widen' hit the worker never reads it —
  // eliminating that wasted copy needs a register-font-once-per-worker
  // protocol redesign and is a follow-up.
  const decision = decideFontCache(cachedFont, req.fontKey, req.codepoints);
  let cf: CachedFont;
  if (decision.action === 'load') {
    // Different font (or first bake) — load into both libraries, replace the
    // cache. msdfgen holds one font module-globally; loadFont below cycles
    // it. The previous entry's hb handles are dropped here; harfbuzzjs
    // reclaims them via its FinalizationRegistry (no explicit destroy
    // exposed). We pass the original `req.fontBuffer` to `hb.Blob` (it keeps
    // a reference) — copying would double the per-bake memory footprint.
    const ttfBytes = new Uint8Array(req.fontBuffer);
    const handle = await host.loadFont(ttfBytes, req.codepoints);
    const hbBlob = new hb.Blob(req.fontBuffer);
    const hbFace = new hb.Face(hbBlob, 0);
    const hbFont = new hb.Font(hbFace);
    cf = {
      fontKey: req.fontKey,
      handle,
      hbBlob,
      hbFace,
      hbFont,
      loadedCps: decision.nextLoadedCps,
    };
    cachedFont = cf;
  } else {
    // Same font as the previous bake — reuse cached handles. On 'widen' the
    // request brought codepoints not yet in the charset, so re-select it
    // (msdfgen's loadFont couples parse + charset, so widening costs one
    // parse; 'reuse' means every cp is already loaded and we skip it). The
    // harfbuzzjs handles need no widening — glyphToPath works for any glyph
    // id.
    // `decideFontCache` only returns 'reuse'/'widen' when a cached font was
    // passed in, so this is non-null here — assert the invariant rather than
    // casting past it.
    if (cachedFont === null) {
      throw new Error('decideFontCache returned reuse/widen with no cached font');
    }
    cf = cachedFont;
    if (decision.action === 'widen') {
      cf.loadedCps = decision.nextLoadedCps;
      cf.handle.setCharset([...cf.loadedCps]);
    }
  }

  const hbFont = cf.hbFont;

  // First pass: bake every glyph + extract its outline path. Collect
  // per-glyph rects + bitmap buffers. Two-pass design because we don't
  // know the total byte length until every bitmap is baked.
  const offsets = new Uint32Array(req.glyphIds.length);
  const metrics: SdfGlyphMetrics[] = new Array(req.glyphIds.length);
  const bitmaps: Array<Uint8Array | null> = new Array(req.glyphIds.length);
  const glyphPathsSvg: string[] = new Array(req.glyphIds.length).fill('');
  let totalBytes = 0;

  for (let i = 0; i < req.codepoints.length; i++) {
    const cp = req.codepoints[i] as number;
    const gid = req.glyphIds[i] as number;

    // Path extraction is done via harfbuzzjs. We re-derive the glyph id
    // from the codepoint rather than trusting `req.glyphIds[i]` to keep
    // the path-extraction step self-consistent with HB's own cmap — if
    // the caller's glyph id was shaped against a different typeface (e.g.
    // a fallback bake against the wrong TTF), we'd otherwise extract the
    // wrong outline. `nominalGlyph` returns undefined for codepoints with
    // no glyph; leave the entry as the default empty string so the
    // stroke renderer skips it.
    const hbGid = hbFont.nominalGlyph(cp);
    if (hbGid !== undefined && hbGid !== 0) {
      try {
        glyphPathsSvg[i] = hbFont.glyphToPath(hbGid);
      } catch {
        // glyphToPath can throw for codepoints whose glyph has no outline
        // (e.g. control characters that happen to resolve to a non-zero
        // glyph id). Leave the path empty; the stroke renderer skips
        // empty-path entries (see buildStrokeGraphics line 85).
      }
    }

    const result = cf.handle.bakeGlyph(cp, {
      sdfSize: req.sdfSize,
      pxRange: req.pxRange,
    });

    if (result === null) {
      // No outline (whitespace, .notdef). Emit a zero-extent metrics entry so
      // the slice's parallel arrays stay aligned; downstream consumers skip the
      // zero-size cell. CRITICAL: a space still has a real horizontal advance —
      // msdfgen returns null for it (nothing to rasterize), but if we report
      // xAdvance: 0 the line cursor never moves past spaces and every word in
      // the run collapses together. The bundled static atlas (msdf-bmfont-xml)
      // carries the real advance; the dynamic baker must too. Read it from
      // harfbuzz — which has the font loaded — and convert design units → the
      // same sdfSize-pixel space inked glyphs use (inked advance is
      // `emFraction * sdfSize`, and emFraction = advance / upem).
      const upem = cf.hbFace.upem;
      const hbAdvance = hbGid !== undefined && hbGid !== 0 ? hbFont.glyphHAdvance(hbGid) : 0;
      const xAdvance = upem > 0 ? (hbAdvance / upem) * req.sdfSize : 0;
      offsets[i] = totalBytes;
      bitmaps[i] = null;
      metrics[i] = {
        glyphId: gid,
        width: 0,
        height: 0,
        xOffset: 0,
        yOffset: 0,
        xAdvance,
      };
      continue;
    }

    offsets[i] = totalBytes;
    bitmaps[i] = result.bitmap;
    totalBytes += result.bitmap.byteLength;

    metrics[i] = {
      glyphId: gid,
      width: result.width,
      height: result.height,
      xOffset: result.xOffset,
      yOffset: result.yOffset,
      xAdvance: result.advance,
    };
  }

  // Second pass: concatenate every glyph's bitmap into one buffer. This is
  // the transferable payload the host slices via `offsets[i]` for byte
  // length `metrics[i].width * metrics[i].height * 4`.
  const combined = new ArrayBuffer(totalBytes);
  const combinedView = new Uint8Array(combined);
  for (const [i, bm] of bitmaps.entries()) {
    if (bm === null) continue;
    combinedView.set(bm, offsets[i] as number);
  }

  // Font metrics in pixel space. msdfgen-wasm reports metrics normalized to
  // em fractions (upem reported as 1), so `1 normalized = sdfSize pixels`.
  const ascenderPx = cf.handle.metrics.ascender * req.sdfSize;
  const lineHeightPx = cf.handle.metrics.lineHeight * req.sdfSize;
  // Upem reported by msdfgen-wasm is always 1 (normalized fractions). The
  // stroke pipeline needs the FONT'S native upem to scale HB design-unit
  // path coords back into pixels, so we read it from harfbuzzjs's Face —
  // that's the authoritative TrueType `head.unitsPerEm` value.
  const upem = cf.hbFace.upem;
  const fontMetrics: SdfFontMetrics = {
    fontSize: req.sdfSize,
    lineHeight: lineHeightPx,
    baseLineOffset: lineHeightPx - ascenderPx,
    upem,
  };

  return {
    type: 'generated',
    requestId: req.requestId,
    glyphIds: req.glyphIds,
    offsets,
    sdfBitmaps: combined,
    metrics,
    fontMetrics,
    glyphPathsSvg,
  };
}
