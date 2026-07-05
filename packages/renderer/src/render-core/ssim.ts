/**
 * Task 9c.1 — windowed SSIM for the SHADOW dual-render parity harness.
 *
 * The flip's parity backbone renders render-core (Skia/Rust) OFFSCREEN alongside
 * the visible PixiJS, both fed the SAME scene at the SAME viewport, and diffs the
 * two framebuffers. A RAW per-pixel diff is useless here: PixiJS and Skia are
 * different rasterizers, so AA edges, sub-pixel coverage, and font hinting differ
 * by a pixel or two EVERYWHERE even when the drawing is "the same". A structural
 * similarity index (SSIM) over small windows tolerates that substrate drift while
 * still catching real divergence (a missing fill, a wrong stroke alignment, a
 * clipped corner) — exactly the false-positive/true-positive split the parity gate
 * needs.
 *
 * This is a standard single-scale windowed SSIM (Wang et al. 2004) computed on a
 * luma (grayscale) projection of each RGBA frame:
 *   - convert each frame to luma (Rec. 601: 0.299 R + 0.587 G + 0.114 B),
 *   - slide a `windowSize`×`windowSize` window with `windowStride` step,
 *   - per window compute μx, μy, σx², σy², σxy and the SSIM term
 *       (2μxμy + C1)(2σxy + C2) / ((μx²+μy²+C1)(σx²+σy²+C2)),
 *   - the global SSIM is the MEAN of the per-window terms (MSSIM).
 *
 * The per-window terms are ALSO returned as a coarse `ssimMap` so the attribution
 * pass can label LOW-similarity windows by the node-kind(s) underneath — turning a
 * scalar "they differ" into "they differ HERE, because of THIS kind".
 *
 * Pure: no DOM, no Skia, no rendering deps. Unit-tested against synthetic frames.
 */

/** Stabilizing constants (Wang et al.), scaled for an 8-bit [0,255] luma range. */
const L = 255; // dynamic range
const K1 = 0.01;
const K2 = 0.03;
const C1 = (K1 * L) * (K1 * L);
const C2 = (K2 * L) * (K2 * L);

/** An RGBA frame buffer (tightly packed, row-major, 4 bytes/pixel). */
export interface RgbaFrame {
  /** `width * height * 4` bytes, row-major, top-left origin, RGBA8888. */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface SsimOptions {
  /** Square window edge in pixels (default 8). */
  windowSize?: number;
  /** Step between window origins in pixels (default = windowSize, non-overlapping). */
  windowStride?: number;
}

/** One window's similarity sample, with its top-left pixel origin + size. */
export interface SsimWindow {
  x: number;
  y: number;
  size: number;
  /** SSIM term for this window, in [-1, 1] (1 = identical). */
  ssim: number;
}

export interface SsimResult {
  /** Mean SSIM across all windows (MSSIM), in [-1, 1]. 1 = pixel-identical. */
  mssim: number;
  /** Per-window similarity samples (the attribution data source). */
  windows: SsimWindow[];
  width: number;
  height: number;
  windowSize: number;
  windowStride: number;
}

/** Rec.601 luma of one RGBA pixel at byte offset `o`. */
function lumaAt(data: Uint8ClampedArray | Uint8Array, o: number): number {
  return 0.299 * data[o]! + 0.587 * data[o + 1]! + 0.114 * data[o + 2]!;
}

/**
 * Project an RGBA frame to a flat luma array (one f64 per pixel, row-major).
 * Alpha is folded onto an opaque-black background so a transparent region of one
 * frame is comparable to an opaque region of the other (render-core paints the
 * background; a captured PixiJS canvas with alpha:false is already opaque).
 */
function toLuma(frame: RgbaFrame): Float64Array {
  const { data, width, height } = frame;
  const out = new Float64Array(width * height);
  for (let i = 0, o = 0; i < out.length; i++, o += 4) {
    const a = data[o + 3]! / 255;
    // Premultiply over black so an unpainted (alpha 0) pixel reads as 0 luma —
    // both substrates render an opaque doc, so this only matters at the fringes.
    out[i] = lumaAt(data, o) * a;
  }
  return out;
}

/**
 * Compute windowed SSIM between two equal-size RGBA frames. Throws if the
 * dimensions differ — the harness always captures both at the same device size.
 */
export function computeSsim(a: RgbaFrame, b: RgbaFrame, options: SsimOptions = {}): SsimResult {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(
      `SSIM frame size mismatch: ${a.width}x${a.height} vs ${b.width}x${b.height}`,
    );
  }
  const width = a.width;
  const height = a.height;
  const windowSize = Math.max(2, options.windowSize ?? 8);
  const windowStride = Math.max(1, options.windowStride ?? windowSize);

  const la = toLuma(a);
  const lb = toLuma(b);

  const windows: SsimWindow[] = [];
  let ssimSum = 0;

  for (let wy = 0; wy + windowSize <= height; wy += windowStride) {
    for (let wx = 0; wx + windowSize <= width; wx += windowStride) {
      let sumA = 0;
      let sumB = 0;
      let sumAA = 0;
      let sumBB = 0;
      let sumAB = 0;
      const n = windowSize * windowSize;
      for (let dy = 0; dy < windowSize; dy++) {
        const row = (wy + dy) * width + wx;
        for (let dx = 0; dx < windowSize; dx++) {
          const va = la[row + dx]!;
          const vb = lb[row + dx]!;
          sumA += va;
          sumB += vb;
          sumAA += va * va;
          sumBB += vb * vb;
          sumAB += va * vb;
        }
      }
      const muA = sumA / n;
      const muB = sumB / n;
      const varA = sumAA / n - muA * muA;
      const varB = sumBB / n - muB * muB;
      const covAB = sumAB / n - muA * muB;

      const ssim =
        ((2 * muA * muB + C1) * (2 * covAB + C2)) /
        ((muA * muA + muB * muB + C1) * (varA + varB + C2));

      windows.push({ x: wx, y: wy, size: windowSize, ssim });
      ssimSum += ssim;
    }
  }

  const mssim = windows.length > 0 ? ssimSum / windows.length : 1;
  return { mssim, windows, width, height, windowSize, windowStride };
}
