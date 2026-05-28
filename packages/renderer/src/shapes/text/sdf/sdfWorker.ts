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
import { createMsdfgenHost, type MsdfgenHost } from './msdfgenHost';
import type {
  HostToWorker,
  SdfFontMetrics,
  SdfGenError,
  SdfGenRequest,
  SdfGenResponse,
  SdfGlyphMetrics,
} from './workerMessages';

declare const self: DedicatedWorkerGlobalScope;

// [sdf-debug] Probe #15 — proves the worker module successfully parsed +
// executed top-level statements. If this log never appears in devtools, the
// worker is failing to load (import resolution, parse error, etc.).
console.log('[sdf-debug] worker.module-init');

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

self.onmessage = (ev: MessageEvent<HostToWorker>): void => {
  const msg = ev.data;
  if (msg.type === 'init-wasm') {
    // [sdf-debug] Probe #10 — worker receives WASM bytes.
    console.log('[sdf-debug] worker.init-wasm', { byteLength: msg.bytes.byteLength });
    cachedWasmBytes = msg.bytes;
    // Ack the host so its `wasmReady` gate resolves and queued `generate`
    // posts can flow. Without this, the host would have to guess when the
    // worker has the bytes (and racing this guess is exactly what produced
    // the original "msdfgen WASM not loaded" production bug).
    self.postMessage({ type: 'init-wasm-ack' });
    return;
  }
  if (msg.type !== 'generate') return;
  // [sdf-debug] Probe #11 — worker receives generate; is WASM ready?
  console.log('[sdf-debug] worker.generate', {
    requestId: msg.requestId,
    wasmReady: cachedWasmBytes !== null,
    hostInstantiated: cachedHost !== null,
    glyphCount: msg.glyphIds.length,
  });

  // Async path — wrap in a promise so we can postMessage the response or
  // error from a single sink.
  generate(msg).then(
    (response) => {
      self.postMessage(response, [
        response.sdfBitmaps,
        response.offsets.buffer as ArrayBuffer,
      ]);
    },
    (err: unknown) => {
      const errMsg: SdfGenError = {
        type: 'error',
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(errMsg);
    },
  );
};

async function generate(req: SdfGenRequest): Promise<SdfGenResponse> {
  if (req.codepoints.length !== req.glyphIds.length) {
    throw new Error(
      `sdfWorker: codepoints/glyphIds length mismatch (${req.codepoints.length} vs ${req.glyphIds.length})`,
    );
  }

  const host = await getMsdfgenHost();
  // Load the TTF into msdfgen for SDF baking. msdfgen owns the bytes for
  // FreeType's parser; the same bytes also feed harfbuzzjs below for path
  // extraction (HB makes its own internal copy via Blob, so the two paths
  // can't interfere even if msdfgen later moves the buffer).
  const ttfBytes = new Uint8Array(req.fontBuffer);
  // Preload the full codepoint set so msdfgen parses the TTF once for the
  // whole bake, not once per glyph (bakeGlyph's lazy charset widen).
  const handle = await host.loadFont(ttfBytes, req.codepoints);

  // Open the same TTF in harfbuzzjs so we can call `glyphToPath(glyphId)`
  // per glyph below. The msdfgen and harfbuzzjs paths are independent —
  // both libraries auto-reclaim their native memory (msdfgen cycles its
  // font on the next `loadFont`; harfbuzzjs uses a FinalizationRegistry).
  // We deliberately use the original `req.fontBuffer` here rather than
  // `ttfBytes.buffer.slice(...)` — `hb.Blob` keeps a reference to the
  // buffer, and copying would double the memory footprint per bake.
  const hbBlob = new hb.Blob(req.fontBuffer);
  const hbFace = new hb.Face(hbBlob, 0);
  const hbFont = new hb.Font(hbFace);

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

    const result = handle.bakeGlyph(cp, {
      sdfSize: req.sdfSize,
      pxRange: req.pxRange,
    });

    if (result === null) {
      // No outline (whitespace, .notdef). Emit a zero-extent metrics entry
      // so the slice's parallel arrays stay aligned; downstream consumers
      // skip zero-size cells.
      offsets[i] = totalBytes;
      bitmaps[i] = null;
      metrics[i] = {
        glyphId: gid,
        width: 0,
        height: 0,
        xOffset: 0,
        yOffset: 0,
        xAdvance: 0,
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
  for (let i = 0; i < bitmaps.length; i++) {
    const bm = bitmaps[i];
    if (bm === null || bm === undefined) continue;
    combinedView.set(bm, offsets[i] as number);
  }

  // Font metrics in pixel space. msdfgen-wasm reports metrics normalized to
  // em fractions (upem reported as 1), so `1 normalized = sdfSize pixels`.
  const ascenderPx = handle.metrics.ascender * req.sdfSize;
  const lineHeightPx = handle.metrics.lineHeight * req.sdfSize;
  // Upem reported by msdfgen-wasm is always 1 (normalized fractions). The
  // stroke pipeline needs the FONT'S native upem to scale HB design-unit
  // path coords back into pixels, so we read it from harfbuzzjs's Face —
  // that's the authoritative TrueType `head.unitsPerEm` value.
  const upem = hbFace.upem;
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
