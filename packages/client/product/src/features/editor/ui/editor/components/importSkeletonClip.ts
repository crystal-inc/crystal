import { cssToRgb24 } from '@repo/paint';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';

const SIZE = 100;
const LOOP_MS = 2250;
const TILE_IN_MS = 350;
const TILE_HOLD_MS = 520;
const TILE_OUT_MS = 860;
const RING_STEP_MS = 390;
const SCATTER_MS = 1210;
/** The look fades out this long once the content shows in its place. */
export const IMPORT_SKELETON_FADE_OUT_MS = 320;
/** Under render-core's 256 primitives per clip. */
const MAX_TILES = 240;
const TILE_SIZE = 150;
const GAP = 0.04;
const bounds = [0, 0, SIZE, SIZE] as const;
const still: CanvasAnimationSample['transform'] = [1, 0, 0, 1, 0, 0];
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const SEGMENT_STEPS = 4;

const ringSteps = (cols: number, rows: number) =>
  Math.max(1, Math.ceil(Math.max(cols, rows) / 2) - 1);

/** 0 (middle) to 1 (edge), in rings shaped like the frame. */
function ringOf(c: number, r: number, cols: number, rows: number): number {
  const reach = (cc: number, rr: number) =>
    Math.max(
      Math.abs(cc + 0.5 - cols / 2) / (cols / 2),
      Math.abs(rr + 0.5 - rows / 2) / (rows / 2),
    );
  const inner = reach(Math.floor((cols - 1) / 2), Math.floor((rows - 1) / 2));
  const outer = reach(0, 0);
  const steps = ringSteps(cols, rows);
  const share = outer > inner ? (reach(c, r) - inner) / (outer - inner) : 0;
  return Math.round(share * steps) / steps;
}

function tileScatter(c: number, r: number): number {
  let h = (c * 374761393 + r * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tiles of about `TILE_SIZE` world units, larger only past `MAX_TILES`. */
function gridFor(width: number, height: number) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let side = Math.max(TILE_SIZE, Math.sqrt((w * h) / MAX_TILES));
  for (;;) {
    const cols = Math.max(1, Math.round(w / side));
    const rows = Math.max(1, Math.round(h / side));
    if (cols * rows <= MAX_TILES) return { cols, rows };
    side *= 1.05;
  }
}

function tileOpacity(phase: number): number {
  if (phase < TILE_IN_MS) return easeOutCubic(phase / TILE_IN_MS);
  if (phase < TILE_HOLD_MS) return 1;
  const out = phase - TILE_HOLD_MS;
  if (out >= TILE_OUT_MS) return 0;
  return 1 - easeOutCubic(out / TILE_OUT_MS);
}

const TILE_PHASES = [
  ...Array.from(
    { length: SEGMENT_STEPS + 1 },
    (_, i) => (TILE_IN_MS * i) / SEGMENT_STEPS,
  ),
  ...Array.from(
    { length: SEGMENT_STEPS + 1 },
    (_, i) => TILE_HOLD_MS + (TILE_OUT_MS * i) / SEGMENT_STEPS,
  ),
];

/** One loop, steady from the first frame. */
function tileSamples(delay: number): CanvasAnimationSample[] {
  const offset = ((delay % LOOP_MS) + LOOP_MS) % LOOP_MS;
  const times = new Set<number>([0, LOOP_MS]);
  for (const phase of TILE_PHASES) times.add((offset + phase) % LOOP_MS);
  // Rounded, so two paths to the same moment give one sample.
  return [...new Set([...times].map((t) => Math.round(t * 1000) / 1000))]
    .sort((a, b) => a - b)
    .map((timeMs) => ({
      timeMs,
      transform: still,
      opacity: tileOpacity((((timeMs - offset) % LOOP_MS) + LOOP_MS) % LOOP_MS),
    }));
}

function importSkeletonClip(cols: number, rows: number): CanvasAnimationClip {
  const w = SIZE / cols;
  const h = SIZE / rows;
  const gx = (w * GAP) / 2;
  const gy = (h * GAP) / 2;
  const steps = ringSteps(cols, rows);
  const rings = new Map<number, { c: number; r: number }[]>();
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1) {
      const ring = ringOf(c, r, cols, rows);
      rings.set(ring, [...(rings.get(ring) ?? []), { c, r }]);
    }
  // A ring's tiles take turns, evenly spaced in a fixed shuffled order.
  const turn = new Map<string, number>();
  for (const members of rings.values())
    members
      .sort((a, b) => tileScatter(a.c, a.r) - tileScatter(b.c, b.r))
      .forEach(({ c, r }, rank) =>
        turn.set(`${c}:${r}`, rank / members.length),
      );
  const cells: { x: number; y: number; w: number; h: number; delay: number }[] =
    [];
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1)
      cells.push({
        x: c * w + gx,
        y: r * h + gy,
        w: w - 2 * gx,
        h: h - 2 * gy,
        delay:
          ringOf(c, r, cols, rows) *
          (steps * RING_STEP_MS + turn.get(`${c}:${r}`)! * SCATTER_MS),
      });
  const tile = (
    cell: (typeof cells)[number],
    samples: CanvasAnimationSample[],
  ): CanvasAnimationPrimitive => ({
    kind: 'roundedRect',
    radius: 0,
    bounds: [cell.x, cell.y, cell.w, cell.h],
    tintSlot: 0,
    samples,
  });
  return {
    id: gridClipId(cols, rows),
    durationMs: LOOP_MS,
    introDurationMs: 0,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: cells.map((cell) => tile(cell, tileSamples(cell.delay))),
    reducedMotion: {
      primitives: cells.map((cell) =>
        tile(cell, [{ timeMs: 0, transform: still, opacity: 1 }]),
      ),
    },
  };
}

const gridClipId = (cols: number, rows: number) =>
  `import-skeleton-${cols}x${rows}`;

/** The clip for a `width` × `height` frame, in world units. */
export function importSkeletonClipId(width: number, height: number): string {
  const { cols, rows } = gridFor(width, height);
  return gridClipId(cols, rows);
}

export function importSkeletonCatalog(
  clipIds: readonly string[],
): CanvasAnimationCatalog {
  const ids = [...new Set(clipIds)].sort();
  return {
    formatVersion: 2,
    sourceFingerprint: `import-skeleton:v9:${ids.join(',')}`,
    sampleRateHz: 60,
    images: [],
    clips: ids.map((id) => {
      const [, cols, rows] = /^import-skeleton-(\d+)x(\d+)$/.exec(id) ?? [];
      return importSkeletonClip(Number(cols), Number(rows));
    }),
  };
}

/** Translucent tile colour for the canvas colour `surface`. */
export function importSkeletonTints(surface: string): readonly number[] {
  const rgb = cssToRgb24(surface);
  const channel = (shift: number) => {
    const c = ((rgb >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.18 ? [0x0f132017] : [0xffffff1a];
}
