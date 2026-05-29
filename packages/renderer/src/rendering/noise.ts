// packages/renderer/src/rendering/noise.ts
//
// Compact deterministic 3D simplex-style value noise, used by the AI generation
// theatre's element dot-fields (`GeneratingOverlayRenderer`) to drive each dot's
// value organically over (cellX, cellY, time). Kept pure + framework-free so the
// curve is unit-testable without a GPU context.
//
// This is a classic Perlin gradient-noise implementation (Ken Perlin's improved
// noise, 2002) with a FIXED permutation table so output is fully reproducible
// across runs and machines — no Math.random anywhere. `noise3` returns a value
// in roughly [-1, 1] (the theoretical Perlin bound is ±sqrt(3)/2 ≈ 0.866 for 3D,
// so in practice the magnitude stays well under 1). Callers that want [0, 1] map
// it as `0.5 + 0.5 * noise3(...)` and clamp.

/** Ken Perlin's reference 256-entry permutation, duplicated to 512 to avoid
 *  index wrapping in the hash. Fixed → deterministic noise. */
const PERM_BASE = [
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142,
  8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117,
  35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71,
  134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41,
  55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89,
  18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226,
  250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182,
  189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43,
  172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97,
  228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107,
  49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138,
  236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
] as const;

// Uint8Array (not number[]) so indexed reads are `number`, not `number |
// undefined` under noUncheckedIndexedAccess — and the values fit a byte.
const PERM = new Uint8Array(512);
for (let i = 0; i < 512; i += 1) PERM[i] = PERM_BASE[i & 255] as number;

/** Permutation lookup masked into [0, 511] → always `number` (in-bounds). */
function p(i: number): number {
  return PERM[i & 511] as number;
}

/** Perlin fade (6t^5 − 15t^4 + 10t^3) — smooth ease for interpolation weights. */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

/** Gradient hash → dot product with one of 12 edge gradients (Perlin 2002). */
function grad(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/**
 * Deterministic 3D Perlin gradient noise.
 *
 * Returns a value in roughly [-1, 1] (magnitude bounded by ~0.866 in practice).
 * Smooth + continuous in all three axes; the same inputs always return the same
 * output (fixed permutation, no RNG). Non-finite inputs collapse to 0 so the
 * caller never gets NaN dots.
 *
 * The AI dot-field uses it as `v = 0.5 + 0.5 * noise3(cellX*freq, cellY*freq,
 * t*speed)`, giving an organic cloudy flow rather than the mechanical bands of a
 * sine wave.
 */
export function noise3(x: number, y: number, z: number): number {
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  const pz = Number.isFinite(z) ? z : 0;

  const X = Math.floor(px) & 255;
  const Y = Math.floor(py) & 255;
  const Z = Math.floor(pz) & 255;

  const xf = px - Math.floor(px);
  const yf = py - Math.floor(py);
  const zf = pz - Math.floor(pz);

  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);

  const A = p(X) + Y;
  const AA = p(A) + Z;
  const AB = p(A + 1) + Z;
  const B = p(X + 1) + Y;
  const BA = p(B) + Z;
  const BB = p(B + 1) + Z;

  return lerp(
    lerp(
      lerp(grad(p(AA), xf, yf, zf), grad(p(BA), xf - 1, yf, zf), u),
      lerp(grad(p(AB), xf, yf - 1, zf), grad(p(BB), xf - 1, yf - 1, zf), u),
      v,
    ),
    lerp(
      lerp(grad(p(AA + 1), xf, yf, zf - 1), grad(p(BA + 1), xf - 1, yf, zf - 1), u),
      lerp(grad(p(AB + 1), xf, yf - 1, zf - 1), grad(p(BB + 1), xf - 1, yf - 1, zf - 1), u),
      v,
    ),
    w,
  );
}
