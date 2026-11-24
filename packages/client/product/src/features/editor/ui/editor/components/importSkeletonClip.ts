import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
} from '@repo/renderer';

const SIZE = 100;
const SWEEP_MS = 1600;
/** The sheen's width, as a share of the frame's, and how many slices draw it. */
const SHEEN = 30;
const SLICES = 12;
const bounds = [0, 0, SIZE, SIZE] as const;
const at = (x: number) => [1, 0, 0, 1, x, 0] as const;

const base: CanvasAnimationPrimitive = {
  kind: 'roundedRect',
  radius: 0,
  bounds,
  tintSlot: 0,
  samples: [{ timeMs: 0, transform: at(0), opacity: 1 }],
};

/** One slice of a soft band, brightest in the middle, swept left to right. */
const slice = (index: number): CanvasAnimationPrimitive => {
  const width = SHEEN / SLICES;
  const centre = (index + 0.5) / SLICES - 0.5;
  const opacity = 0.9 * Math.exp(-(centre * centre) / 0.06);
  return {
    kind: 'roundedRect',
    radius: 0,
    bounds: [index * width, 0, width, SIZE],
    tintSlot: 1,
    samples: [
      { timeMs: 0, transform: at(-SHEEN), opacity },
      { timeMs: SWEEP_MS, transform: at(SIZE), opacity },
    ],
  };
};

const shimmer: CanvasAnimationClip = {
  id: 'import-skeleton',
  durationMs: SWEEP_MS,
  introDurationMs: 0,
  loop: true,
  fill: 'both',
  space: 'world',
  bounds,
  clip: bounds,
  primitives: [base, ...Array.from({ length: SLICES }, (_, i) => slice(i))],
  reducedMotion: { primitives: [base] },
};

/** The loading veil over a frame holding an import's place: grey, with a sheen. */
export const importSkeletonCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'import-skeleton:v1',
  sampleRateHz: 60,
  images: [],
  clips: [shimmer],
};

/** Base grey, then the sheen, as straight RGBA. */
export const IMPORT_SKELETON_TINTS: readonly number[] = [
  0xecedf0ff, 0xfafbfcff,
];
