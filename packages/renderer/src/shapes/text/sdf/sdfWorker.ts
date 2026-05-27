/// <reference lib="webworker" />

/**
 * SDF worker entry point — Phase 4 (msdfgen-wasm).
 *
 * Replaces the prior `harfbuzzjs + webgl-sdf-generator` path with a single
 * call into the `msdfgenHost` adapter. msdfgen-wasm wraps the upstream
 * Chlumsky msdfgen (true multi-channel MSDF via FreeType + the Skia overlap
 * fix) and bakes one glyph at a time at variable-rect dimensions matching
 * the static .fnt convention.
 *
 * Message protocol:
 *   - `init-wasm` (one-shot at boot): main thread fetches the msdfgen WASM
 *     via Vite's `?url` import + fetch and transfers the bytes to the
 *     worker. The worker caches them; the first `generate` request
 *     lazily instantiates the Msdfgen module.
 *   - `generate`: per-font batched bake request. The worker loads the
 *     supplied TTF into msdfgen, iterates `codepoints[i]`, and packs each
 *     result into the response buffer.
 *
 * Variable-rect output (Phase 4 → Phase 5 handoff):
 *   Each glyph's bitmap is `width × height × 4` bytes (RGBA8), where
 *   `width` and `height` are msdfgen's inked-region-plus-pxRange/2-padding
 *   dimensions — NOT the fixed `sdfSize × sdfSize` tiles the legacy worker
 *   emitted. The metrics arrays carry per-glyph dimensions so Phase 5's
 *   updated `sdfFontBuilder` can pack variable rects via shelf-pack.
 *
 *   TODO(phase-5): until `sdfFontBuilder` is updated, its fixed-cell
 *   page-pack loop reads `sdfSize * sdfSize * 3` bytes per cell from this
 *   buffer regardless of actual rect size — mechanically loadable but
 *   visually broken (wrong glyph alignment, channels offset, garbage
 *   tails). Phase 5 rewrites the builder to honor variable rects.
 *
 *   TODO(phase-6): glyph SVG paths land as empty strings here. The static
 *   stroke pipeline reads them from harfbuzzjs on the main thread until
 *   msdfgen-wasm's path extraction is plumbed through.
 */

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

let cachedWasmBytes: ArrayBuffer | null = null;
let cachedHost: Promise<MsdfgenHost> | null = null;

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
    cachedWasmBytes = msg.bytes;
    return;
  }
  if (msg.type !== 'generate') return;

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
  const handle = await host.loadFont(new Uint8Array(req.fontBuffer));

  // First pass: bake every glyph, collect per-glyph rects + bitmap buffers.
  // Two-pass design because we don't know the total byte length until every
  // bitmap is baked.
  const offsets = new Uint32Array(req.glyphIds.length);
  const metrics: SdfGlyphMetrics[] = new Array(req.glyphIds.length);
  const bitmaps: Array<Uint8Array | null> = new Array(req.glyphIds.length);
  let totalBytes = 0;

  for (let i = 0; i < req.codepoints.length; i++) {
    const cp = req.codepoints[i] as number;
    const gid = req.glyphIds[i] as number;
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
  const fontMetrics: SdfFontMetrics = {
    fontSize: req.sdfSize,
    lineHeight: lineHeightPx,
    baseLineOffset: lineHeightPx - ascenderPx,
    // Threaded through for protocol compatibility — msdfgen-wasm normalizes
    // to em fractions internally so this is always 1 from the new pipeline.
    upem: handle.metrics.upem,
  };

  // TODO(phase-6): wire msdfgen-wasm path extraction. Until then, every
  // entry is the empty string and the static stroke bridge handles paths
  // via main-thread harfbuzzjs.
  const glyphPathsSvg: string[] = new Array(req.glyphIds.length).fill('');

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
