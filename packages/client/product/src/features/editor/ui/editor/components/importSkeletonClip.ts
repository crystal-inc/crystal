import { cssToRgb24 } from '@repo/paint';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';

const SIZE = 100;
/** One pass of the wave across the frame; it starts over without a pause. */
export const IMPORT_SKELETON_LOOP_MS = 1800;
/**
 * A tile's pulse within its own loop, as the agent's loader cells pulse:
 * dark, up to its peak, down to an afterglow, dark again for the rest.
 */
export const IMPORT_SKELETON_PULSE: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.35, 0.9],
  [0.55, 0.35],
  [0.75, 0],
  [1, 0],
];
/** Columns light one after another across the whole loop, so the wave never
 * pauses: the first column lights again just after the last. */
/** How far behind the middle row the top and bottom rows light. */
const ROW_LAG = 0.2;
/** The frame's faint ground fades in this long when it first shows. */
export const IMPORT_SKELETON_FADE_MS = 400;
/** The look fades out this long once the content shows in its place. */
export const IMPORT_SKELETON_FADE_OUT_MS = 320;
/** Tiles a clip may draw, under render-core's 256 primitives per clip. */
const MAX_TILES = 240;
/** Space between tiles, as a share of the frame's width. */
const GAP = 0.004;
/** A tile's resting opacity under reduced motion, as the agent's cells rest. */
const REDUCED_TILE_OPACITY = 0.4;
/** Frame proportions (height / width) a clip is drawn for; the nearest plays. */
const ASPECTS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
const bounds = [0, 0, SIZE, SIZE] as const;
const still: CanvasAnimationSample['transform'] = [1, 0, 0, 1, 0, 0];
const easeInOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
/** Poses per eased segment; render-core interpolates linearly between them. */
const SEGMENT_STEPS = 5;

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

/** A tile's opacity `fraction` of the way into its own loop (eased per segment). */
export function importSkeletonPulse(fraction: number): number {
  for (let i = 1; i < IMPORT_SKELETON_PULSE.length; i += 1) {
    const [t1, o1] = IMPORT_SKELETON_PULSE[i]!;
    if (fraction > t1) continue;
    const [t0, o0] = IMPORT_SKELETON_PULSE[i - 1]!;
    return o0 + (o1 - o0) * easeInOutSine((fraction - t0) / (t1 - t0 || 1));
  }
  return 0;
}

/** Where in its loop a pose is taken: every segment of the pulse, eased. */
const PULSE_PHASES = IMPORT_SKELETON_PULSE.slice(1).flatMap(([t1], i) => {
  const t0 = IMPORT_SKELETON_PULSE[i]![0];
  return Array.from(
    { length: SEGMENT_STEPS },
    (_, k) =>
      (t0 + ((t1 - t0) * (k + 1)) / SEGMENT_STEPS) * IMPORT_SKELETON_LOOP_MS,
  );
});

/**
 * One tile's samples over the intro (the first pass, dark before its turn)
 * and the loop after it, whose wrap meets the intro's end exactly.
 */
function tileSamples(delay: number): CanvasAnimationSample[] {
  const loop = IMPORT_SKELETON_LOOP_MS;
  const times = new Set<number>([0, loop, 2 * loop, delay]);
  for (const phase of [0, ...PULSE_PHASES]) {
    times.add(delay + phase);
    times.add(loop + ((delay + phase) % loop));
  }
  return [...times]
    .filter((t) => t >= 0 && t <= 2 * loop)
    .sort((a, b) => a - b)
    .map((timeMs) => ({
      timeMs,
      transform: still,
      opacity:
        timeMs < delay
          ? 0
          : importSkeletonPulse(((timeMs - delay) % loop) / loop),
    }));
}

/**
 * The look for frames `aspect` times taller than wide: a faint ground, and
 * over it a wave of tiles crossing the frame left to right, the middle rows
 * leading, each tile lighting briefly and dimming as the next ones light —
 * the agent's loader, drawn at the size of the page.
 */
function tiles(aspect: number, index: number): CanvasAnimationClip {
  const { cols, rows } = importSkeletonGrid(aspect);
  const w = SIZE / cols;
  const h = SIZE / rows;
  // The clip is stretched over the frame: the same gap on the canvas both ways.
  const gx = (SIZE * GAP) / 2;
  const gy = gx / aspect;
  const middle = (rows - 1) / 2;
  const cells: { rect: [number, number, number, number]; delay: number }[] = [];
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < cols; c += 1)
      cells.push({
        rect: [c * w + gx, r * h + gy, w - 2 * gx, h - 2 * gy],
        // Wrapped into the loop: a lagging row's last tiles light at its start.
        delay:
          (IMPORT_SKELETON_LOOP_MS *
            (c / cols +
              (Math.abs(r - middle) / Math.max(1, middle)) * ROW_LAG)) %
          IMPORT_SKELETON_LOOP_MS,
      });
  const tile = (
    rect: [number, number, number, number],
    samples: CanvasAnimationSample[],
  ): CanvasAnimationPrimitive => ({
    kind: 'roundedRect',
    radius: 0,
    bounds: rect,
    tintSlot: 0,
    samples,
  });
  const ground = (
    samples: CanvasAnimationSample[],
  ): CanvasAnimationPrimitive => ({
    kind: 'roundedRect',
    radius: 0,
    bounds,
    tintSlot: 1,
    samples,
  });
  const fadeSteps = 12;
  return {
    id: `import-skeleton-${index}`,
    durationMs: IMPORT_SKELETON_LOOP_MS,
    introDurationMs: IMPORT_SKELETON_LOOP_MS,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: [
      ground(
        Array.from({ length: fadeSteps + 1 }, (_, i) => ({
          timeMs: (IMPORT_SKELETON_FADE_MS * i) / fadeSteps,
          transform: still,
          opacity: easeOutCubic(i / fadeSteps),
        })),
      ),
      ...cells.map(({ rect, delay }) => tile(rect, tileSamples(delay))),
    ],
    // Still: the ground, and every tile resting dim.
    reducedMotion: {
      primitives: [
        ground([{ timeMs: 0, transform: still, opacity: 1 }]),
        ...cells.map(({ rect }) =>
          tile(rect, [
            { timeMs: 0, transform: still, opacity: REDUCED_TILE_OPACITY },
          ]),
        ),
      ],
    },
  };
}

/** The loading veil over a frame holding an import's place: a wave of tiles. */
export const importSkeletonCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'import-skeleton:v6-wave',
  sampleRateHz: 60,
  images: [],
  clips: ASPECTS.map(tiles),
};

/** The clip drawn for a `width` × `height` frame. */
export function importSkeletonClipId(width: number, height: number): string {
  const aspect = width > 0 ? height / width : 1;
  let best = 0;
  ASPECTS.forEach((candidate, index) => {
    if (
      Math.abs(Math.log(candidate / aspect)) <
      Math.abs(Math.log(ASPECTS[best]! / aspect))
    )
      best = index;
  });
  return `import-skeleton-${best}`;
}

/**
 * The tiles' colour, then the frame's ground, as straight RGBA over the
 * canvas colour `surface`: translucent, so both sit on any canvas colour — a
 * cool shade on a light canvas, a lift on a dark one.
 */
export function importSkeletonTints(surface: string): readonly number[] {
  const rgb = cssToRgb24(surface);
  const channel = (shift: number) => {
    const c = ((rgb >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.18 ? [0x0f13201c, 0x0f13200b] : [0xffffff1f, 0xffffff0b];
}
