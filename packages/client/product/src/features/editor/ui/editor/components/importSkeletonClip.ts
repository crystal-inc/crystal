import { cssToRgb24 } from '@repo/paint';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';

const SIZE = 100;
/**
 * A new wave leaves the middle this often. A wave takes longer than this to
 * reach the edges, so the next one is already on its way out behind it.
 */
export const IMPORT_SKELETON_LOOP_MS = 1950;
/** A tile fades in this quickly, in place. */
export const IMPORT_SKELETON_TILE_IN_MS = 300;
/** A tile starts fading away this far into its own loop… */
export const IMPORT_SKELETON_TILE_HOLD_MS = 450;
/** …and is gone this long after, dark until its next turn. */
export const IMPORT_SKELETON_TILE_OUT_MS = 750;
/** Each ring starts this much after the one inside it: the wave moves at
 * the same pace over every frame, as its tiles are the same size. */
export const IMPORT_SKELETON_RING_STEP_MS = 337.5;
/** Within its ring, each tile starts up to this much late, the same every loop. */
export const IMPORT_SKELETON_SCATTER_MS = 1050;
/** The look fades out this long once the content shows in its place. */
export const IMPORT_SKELETON_FADE_OUT_MS = 320;
/** Tiles a clip may draw, under render-core's 256 primitives per clip. */
const MAX_TILES = 240;
/** A tile's side on the canvas, in world units, on every frame that can hold
 * it within `MAX_TILES`; a larger frame gets proportionally larger tiles. */
export const IMPORT_SKELETON_TILE_SIZE = 150;
/** Space between tiles, as a share of a tile's side. */
const GAP = 0.04;
const bounds = [0, 0, SIZE, SIZE] as const;
const still: CanvasAnimationSample['transform'] = [1, 0, 0, 1, 0, 0];
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** Poses per eased segment; render-core interpolates linearly between them. */
const SEGMENT_STEPS = 4;

/** How many rings out from the middle a `cols` × `rows` grid has. */
export function importSkeletonRingSteps(cols: number, rows: number): number {
  return Math.max(1, Math.ceil(Math.max(cols, rows) / 2) - 1);
}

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
  const steps = importSkeletonRingSteps(cols, rows);
  const share = outer > inner ? (reach(c, r) - inner) / (outer - inner) : 0;
  return Math.round(share * steps) / steps;
}

/** A tile's fixed share of the scatter, in [0, 1), from its place alone. */
export function tileScatter(c: number, r: number): number {
  let h = (c * 374761393 + r * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Columns and rows for a `width` × `height` frame (world units): square-ish
 * tiles of about `IMPORT_SKELETON_TILE_SIZE`, larger only where the frame
 * would need more than `MAX_TILES`, so tiles look alike from frame to frame.
 */
export function importSkeletonGrid(
  width: number,
  height: number,
): { cols: number; rows: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let side = Math.max(
    IMPORT_SKELETON_TILE_SIZE,
    Math.sqrt((w * h) / MAX_TILES),
  );
  for (;;) {
    const cols = Math.max(1, Math.round(w / side));
    const rows = Math.max(1, Math.round(h / side));
    if (cols * rows <= MAX_TILES) return { cols, rows };
    side *= 1.05;
  }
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
 * One tile's samples over the intro (`intro` ms, dark before its first turn)
 * and the loop after it, whose wrap meets the intro's end exactly.
 */
function tileSamples(delay: number, intro: number): CanvasAnimationSample[] {
  const loop = IMPORT_SKELETON_LOOP_MS;
  const end = intro + loop;
  const times = new Set<number>([0, intro, end, delay]);
  for (let start = delay; start < end + loop; start += loop)
    for (const phase of TILE_PHASES) times.add(start + phase);
  for (const phase of TILE_PHASES)
    times.add(intro + ((((delay + phase - intro) % loop) + loop) % loop));
  // Rounded, so two paths to the same moment give one sample.
  return [...new Set([...times].map((t) => Math.round(t * 1000) / 1000))]
    .filter((t) => t >= 0 && t <= end)
    .sort((a, b) => a - b)
    .map((timeMs) => ({
      timeMs,
      transform: still,
      opacity: timeMs < delay ? 0 : tileOpacity((timeMs - delay) % loop),
    }));
}

/**
 * The look for a frame `cols` × `rows` tiles large: the frame fills in
 * tiles, the middle first and the edges last, the way the canvas bakes its
 * own tiles; each holds briefly and fades as the fill reaches the edges, and
 * the middle fills again as the edges fade.
 */
export function importSkeletonClip(
  cols: number,
  rows: number,
): CanvasAnimationClip {
  const w = SIZE / cols;
  const h = SIZE / rows;
  // Tiles are nearly square on the canvas, so the same share gaps them both ways.
  const gx = (w * GAP) / 2;
  const gy = (h * GAP) / 2;
  // Rings shaped like the frame, so the fill meets all four edges together.
  // Within a ring the tiles start one after another, evenly spaced over the
  // scatter in a fixed shuffled order, so no part of a ring lights at once.
  const ringOf = (c: number, r: number) => importSkeletonRing(c, r, cols, rows);
  const steps = importSkeletonRingSteps(cols, rows);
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
          (steps * IMPORT_SKELETON_RING_STEP_MS +
            turn.get(`${c}:${r}`)! * IMPORT_SKELETON_SCATTER_MS),
      });
  // The first pass runs until every tile has had its first turn.
  const latest = Math.max(...cells.map((cell) => cell.delay));
  const intro =
    Math.ceil((latest + 1) / IMPORT_SKELETON_LOOP_MS) * IMPORT_SKELETON_LOOP_MS;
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
    id: importSkeletonGridClipId(cols, rows),
    durationMs: IMPORT_SKELETON_LOOP_MS,
    introDurationMs: intro,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: cells.map((cell) => tile(cell, tileSamples(cell.delay, intro))),
    // Still: every tile in place, nothing moving.
    reducedMotion: {
      primitives: cells.map((cell) =>
        tile(cell, [{ timeMs: 0, transform: still, opacity: 1 }]),
      ),
    },
  };
}

function importSkeletonGridClipId(cols: number, rows: number): string {
  return `import-skeleton-${cols}x${rows}`;
}

/** The clip drawn for a `width` × `height` frame (world units). */
export function importSkeletonClipId(width: number, height: number): string {
  const { cols, rows } = importSkeletonGrid(width, height);
  return importSkeletonGridClipId(cols, rows);
}

/**
 * The loading veil's clips for the given clip ids: built for the frames on
 * screen, since each frame's grid follows its own size.
 */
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
