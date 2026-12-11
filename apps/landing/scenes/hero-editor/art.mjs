/**
 * The board's imagery, painted at build time: liquid, grainy fields like a
 * long exposure of folded silk. Domain-warped value noise (each point pulled
 * through two layers of fractal noise) gives the folds; a palette maps it to
 * colour; seeded grain gives the film. Everything comes from the seed, so a
 * build paints the same pixels every time.
 */

/** Mulberry32: a small seeded generator. */
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth 2D value noise on a seeded lattice. */
function valueNoise(seed) {
  const random = generator(seed);
  const size = 256;
  const lattice = Float32Array.from({ length: size * size }, random);
  const at = (x, y) => lattice[(y & (size - 1)) * size + (x & (size - 1))];
  const smooth = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = smooth(x - xi);
    const v = smooth(y - yi);
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function fractal(noise, x, y, octaves = 5) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * noise(x * frequency, y * frequency);
    frequency *= 2.02;
    amplitude *= 0.5;
  }
  return sum;
}

const hex = (value) =>
  [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));

/** Colour at `t` (0..1) along `stops` ([offset, '#rrggbb']…), smoothly. */
function ramp(stops) {
  const parsed = stops.map(([offset, colour]) => [offset, hex(colour)]);
  return (t) => {
    const index = parsed.findIndex(([offset]) => offset >= t);
    if (index <= 0) return parsed[index === 0 ? 0 : parsed.length - 1][1];
    const [o0, c0] = parsed[index - 1];
    const [o1, c1] = parsed[index];
    const p = (t - o0) / (o1 - o0);
    const s = p * p * (3 - 2 * p);
    return c0.map((channel, k) => channel + (c1[k] - channel) * s);
  };
}

/**
 * Paint one image: `width` × `height` raw RGB.
 * - `zoom`: how large the folds are (lower is larger);
 * - `warp`: how far each point is pulled (the folds' fluidity);
 * - `stops`: the palette from the field's low to high values;
 * - `grain`: the film's strength (0..1);
 * - `stipple`: instead of a smooth palette, sprayed dots: each pixel is
 *   `ink` with the chance the field gives it (raised to `gamma`), else
 *   `paper`, like a print dithered by hand.
 */
export function paint({
  width,
  height,
  seed,
  zoom,
  warp,
  stops = [],
  grain = 0,
  octaves = 3,
  shift = [0, 0],
  stipple,
}) {
  const noise = valueNoise(seed);
  const colour = ramp(stops);
  const random = generator(seed * 7919 + 1);
  const pixels = Buffer.alloc(width * height * 3);
  const unit = Math.max(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = (x / unit) * zoom + shift[0];
      const py = (y / unit) * zoom + shift[1];
      const qx = fractal(noise, px, py, octaves);
      const qy = fractal(noise, px + 5.2, py + 1.3, octaves);
      const rx = fractal(
        noise,
        px + warp * qx + 1.7,
        py + warp * qy + 9.2,
        octaves,
      );
      const ry = fractal(
        noise,
        px + warp * qx + 8.3,
        py + warp * qy + 2.8,
        octaves,
      );
      const field = fractal(noise, px + warp * rx, py + warp * ry, octaves);
      const t = Math.min(1, Math.max(0, (field - 0.2) / 0.6));
      const film = (random() - 0.5) * 255 * grain;
      const [r, g, b] = stipple
        ? random() < t ** stipple.gamma
          ? hex(stipple.ink)
          : hex(stipple.paper)
        : colour(t);
      const i = (y * width + x) * 3;
      pixels[i] = Math.max(0, Math.min(255, r + film));
      pixels[i + 1] = Math.max(0, Math.min(255, g + film));
      pixels[i + 2] = Math.max(0, Math.min(255, b + film));
    }
  }
  return pixels;
}
