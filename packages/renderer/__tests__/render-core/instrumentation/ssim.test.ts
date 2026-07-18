import { describe, it, expect } from 'vitest';
import { computeSsim, type RgbaFrame } from '@repo/renderer/render-core/instrumentation/ssim';

/** Build a solid-color opaque RGBA frame. */
function solidFrame(width: number, height: number, r: number, g: number, b: number): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let o = 0; o < data.length; o += 4) {
    data[o] = r;
    data[o + 1] = g;
    data[o + 2] = b;
    data[o + 3] = 255;
  }
  return { data, width, height };
}

/** Paint an opaque rect into a frame (top-left origin). */
function paintRect(frame: RgbaFrame, rx: number, ry: number, rw: number, rh: number, gray: number): void {
  const { data, width } = frame;
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const o = (y * width + x) * 4;
      data[o] = gray;
      data[o + 1] = gray;
      data[o + 2] = gray;
      data[o + 3] = 255;
    }
  }
}

describe('computeSsim', () => {
  it('reports MSSIM ≈ 1 for two identical frames', () => {
    const a = solidFrame(32, 32, 120, 60, 200);
    const b = solidFrame(32, 32, 120, 60, 200);
    const result = computeSsim(a, b, { windowSize: 8 });
    expect(result.mssim).toBeCloseTo(1, 5);
    // 32/8 = 4 windows per axis → 16 windows.
    expect(result.windows.length).toBe(16);
    for (const w of result.windows) expect(w.ssim).toBeGreaterThan(0.999);
  });

  it('tolerates small uniform luma drift (substrate AA simulation)', () => {
    // A 1-level brightness shift everywhere — the kind of sub-pixel/AA drift the
    // gate must NOT treat as a divergence. SSIM stays very high.
    const a = solidFrame(32, 32, 100, 100, 100);
    const b = solidFrame(32, 32, 101, 101, 101);
    const result = computeSsim(a, b, { windowSize: 8 });
    expect(result.mssim).toBeGreaterThan(0.99);
  });

  it('drops the SSIM of windows over a real structural difference', () => {
    const a = solidFrame(32, 32, 0, 0, 0);
    const b = solidFrame(32, 32, 0, 0, 0);
    // Paint a bright rect in `b`'s top-left 8×8 window only.
    paintRect(b, 0, 0, 8, 8, 255);
    const result = computeSsim(a, b, { windowSize: 8 });
    const topLeft = result.windows.find((w) => w.x === 0 && w.y === 0)!;
    const elsewhere = result.windows.find((w) => w.x === 16 && w.y === 16)!;
    // The divergent window is far below the parity gate; an untouched one is ~1.
    expect(topLeft.ssim).toBeLessThan(0.5);
    expect(elsewhere.ssim).toBeGreaterThan(0.999);
    // The global MSSIM dips below the parity gate (1 of 16 windows fully diverged).
    expect(result.mssim).toBeLessThan(0.995);
  });

  it('produces a window grid at the requested size + stride', () => {
    const a = solidFrame(24, 16, 50, 50, 50);
    const b = solidFrame(24, 16, 50, 50, 50);
    const result = computeSsim(a, b, { windowSize: 8 });
    // 24/8 = 3 across, 16/8 = 2 down → 6 windows.
    expect(result.windows.length).toBe(6);
    expect(result.windowSize).toBe(8);
  });

  it('throws on a frame-size mismatch', () => {
    const a = solidFrame(16, 16, 0, 0, 0);
    const b = solidFrame(16, 8, 0, 0, 0);
    expect(() => computeSsim(a, b)).toThrow(/size mismatch/i);
  });
});
