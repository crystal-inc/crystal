import { cssToRgb24 } from '@repo/paint';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';

const SIZE = 100;
/**
 * One loop of the tiles: they fill in from the middle out, and the middle
 * fades as the edges fill, so the next fill starts as the last one ends.
 */
export const IMPORT_SKELETON_LOOP_MS = 1850;
/** A tile fades in this quickly, in place. */
export const IMPORT_SKELETON_TILE_IN_MS = 200;
/** A tile starts fading away this far into its own loop… */
export const IMPORT_SKELETON_TILE_HOLD_MS = 300;
/** …and is gone this long after, dark until its next turn. */
export const IMPORT_SKELETON_TILE_OUT_MS = 500;
/** The outermost ring starts this much after the middle one. */
export const IMPORT_SKELETON_SPREAD_MS = 900;
/** Within its ring, each tile starts up to this much late, the same every loop. */
export const IMPORT_SKELETON_SCATTER_MS = 700;
/** The look fades out this long once the content shows in its place. */
export const IMPORT_SKELETON_FADE_OUT_MS = 320;
/** Tiles a clip may draw, under render-core's 256 primitives per clip. */
const MAX_TILES = 200;
/** Space between tiles, as a share of the frame's width. */
const GAP = 0.004;
/** Neighbouring clip proportions differ by this factor. */
export const IMPORT_SKELETON_ASPECT_STEP = 1.4;
/**
 * Frame proportions (height / width) a clip is drawn for, from one fifth to
 * about twenty times taller than wide; the nearest plays, so its tiles stay
 * nearly square, and its rings follow the frame's own shape either way.
 */
const ASPECTS = Array.from(
  { length: 15 },
  (_, i) => 0.2 * IMPORT_SKELETON_ASPECT_STEP ** i,
);
const bounds = [0, 0, SIZE, SIZE] as const;
const still: CanvasAnimationSample['transform'] = [1, 0, 0, 1, 0, 0];
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** Poses per eased segment; render-core interpolates linearly between them. */
const SEGMENT_STEPS = 4;

/**
 * How far out a tile's ring is, from 0 (the middle) to 1 (the edge): rings
 * are shaped like the frame and come in one step per tile from the middle.
 */
export function importSkeletonRing(
  c: number,
  r: number,
  cols: number,
  rows: number,
): number {
  // A tile's centre as a share of the frame's half width and half height.
  const reach = (cc: number, rr: number) =>
    Math.max(
      Math.abs(cc + 0.5 - cols / 2) / (cols / 2),
      Math.abs(rr + 0.5 - rows / 2) / (rows / 2),
    );
  const inner = reach(Math.floor((cols - 1) / 2), Math.floor((rows - 1) / 2));
  const outer = reach(0, 0);
  const steps = Math.max(1, Math.ceil(Math.max(cols, rows) / 2) - 1);
  const share = outer > inner ? (reach(c, r) - inner) / (outer - inner) : 0;
  return Math.round(share * steps) / steps;
}

/** A tile's fixed share of the scatter, in [0, 1), from its place alone. */
export function tileScatter(c: number, r: number): number {
  let h = (c * 374761393 + r * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Columns and rows of roughly square tiles for frames `aspect` times taller than wide. */
export function importSkeletonGrid(aspect: number): {
  cols: number;
  rows: number;
} {
  const cols = Math.min(
    8,
    Math.max(3, Math.floor(Math.sqrt(MAX_TILES / aspect))),
  );
  const rows = Math.min(
    Math.floor(MAX_TILES / cols),
    Math.max(2, Math.round(cols * aspect)),
  );
  return { cols, rows };
}

/** A tile's opacity `phase` ms into its own loop; tiles never change size. */
function tileOpacity(phase: number): number {
  if (phase < IMPORT_SKELETON_TILE_IN_MS)
    return easeOutCubic(phase / IMPORT_SKELETON_TILE_IN_MS);
  if (phase < IMPORT_SKELETON_TILE_HOLD_MS) return 1;
  const out = phase - IMPORT_SKELETON_TILE_HOLD_MS;
  if (out >= IMPORT_SKELETON_TILE_OUT_MS) return 0;
  return 1 - easeOutCubic(out / IMPORT_SKELETON_TILE_OUT_MS);
}

/** Where in its loop a tile is, `delay` after the first: the phases a pose is taken at. */
const TILE_PHASES = [
  ...Array.from(
    { length: SEGMENT_STEPS + 1 },
    (_, i) => (IMPORT_SKELETON_TILE_IN_MS * i) / SEGMENT_STEPS,
  ),
  ...Array.from(
    { length: SEGMENT_STEPS + 1 },
    (_, i) =>
      IMPORT_SKELETON_TILE_HOLD_MS +
      (IMPORT_SKELETON_TILE_OUT_MS * i) / SEGMENT_STEPS,
  ),
];

/**
 * One tile's samples over the intro (the first loop, nothing before its
 * delay) and the loop after it, whose wrap meets the intro's end exactly.
 */
function tileSamples(delay: number): CanvasAnimationSample[] {
  const loop = IMPORT_SKELETON_LOOP_MS;
  const times = new Set<number>([0, loop, 2 * loop, delay]);
  for (const phase of TILE_PHASES) {
    times.add(delay + phase);
    times.add(loop + ((delay + phase) % loop));
  }
  return [...times]
    .filter((t) => t >= 0 && t <= 2 * loop)
    .sort((a, b) => a - b)
    .map((timeMs) => ({
      timeMs,
      transform: still,
      opacity: timeMs < delay ? 0 : tileOpacity((timeMs - delay) % loop),
    }));
}

/**
 * The look for frames `aspect` times taller than wide: the frame fills in
 * tiles, the middle first and the edges last, the way the canvas bakes its
 * own tiles; each holds briefly and fades as the fill reaches the edges, and
 * the middle fills again as the edges fade.
 */
function tiles(aspect: number, index: number): CanvasAnimationClip {
  const { cols, rows } = importSkeletonGrid(aspect);
  const w = SIZE / cols;
  const h = SIZE / rows;
  // The clip is stretched over the frame: the same gap on the canvas both ways.
  const gx = (SIZE * GAP) / 2;
  const gy = gx / aspect;
  // Rings shaped like the frame, so the fill meets all four edges together.
  // Within a ring the tiles start one after another, evenly spaced over the
  // scatter in a fixed shuffled order, so no part of a ring lights at once.
  const ringOf = (c: number, r: number) => importSkeletonRing(c, r, cols, rows);
  const rings = new Map<number, { c: number; r: number }[]>();
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1) {
      const ring = ringOf(c, r);
      const members = rings.get(ring) ?? [];
      members.push({ c, r });
      rings.set(ring, members);
    }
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
        // The scatter grows outwards: a small inner ring stays close behind
        // the one inside it, so the wave never breaks.
        delay:
          ringOf(c, r) *
          (IMPORT_SKELETON_SPREAD_MS +
            turn.get(`${c}:${r}`)! * IMPORT_SKELETON_SCATTER_MS),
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
    id: `import-skeleton-${index}`,
    durationMs: IMPORT_SKELETON_LOOP_MS,
    introDurationMs: IMPORT_SKELETON_LOOP_MS,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: cells.map((cell) => tile(cell, tileSamples(cell.delay))),
    // Still: every tile in place, nothing moving.
    reducedMotion: {
      primitives: cells.map((cell) =>
        tile(cell, [{ timeMs: 0, transform: still, opacity: 1 }]),
      ),
    },
  };
}

/** The loading veil over a frame holding an import's place: tiles filling in. */
export const importSkeletonCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'import-skeleton:v7-tiles',
  sampleRateHz: 60,
  images: [],
  clips: ASPECTS.map(tiles),
};

/** The index of the clip drawn for a `width` × `height` frame. */
export function importSkeletonClipIndex(width: number, height: number): number {
  const aspect = width > 0 && height > 0 ? height / width : 1;
  let best = 0;
  ASPECTS.forEach((candidate, index) => {
    if (
      Math.abs(Math.log(candidate / aspect)) <
      Math.abs(Math.log(ASPECTS[best]! / aspect))
    )
      best = index;
  });
  return best;
}

/** The proportion (height / width) clip `index` is drawn for. */
export function importSkeletonClipAspect(index: number): number {
  return ASPECTS[index]!;
}

/** The clip drawn for a `width` × `height` frame. */
export function importSkeletonClipId(width: number, height: number): string {
  return `import-skeleton-${importSkeletonClipIndex(width, height)}`;
}

/**
 * The tiles' colour, as straight RGBA over the canvas colour `surface`:
 * translucent, so it sits on any canvas colour — a faint cool shade on a
 * light canvas, a faint lift on a dark one.
 */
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
