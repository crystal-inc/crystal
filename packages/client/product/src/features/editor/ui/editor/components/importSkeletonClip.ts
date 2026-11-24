import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
} from '@repo/renderer';

const SIZE = 100;
/** The sheen's width, as a share of the frame's, and how many slices draw it. */
const SHEEN = 30;
const SLICES = 12;
/** How far the sheen leans on the canvas: x moves back this much per unit down. */
const LEAN = 0.35;
/** Clip units per millisecond the sheen sweeps at. */
const SPEED = 130 / 1600;
/** Frame proportions (height / width) a clip is drawn for; the nearest plays. */
const ASPECTS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
const bounds = [0, 0, SIZE, SIZE] as const;

const base: CanvasAnimationPrimitive = {
  kind: 'roundedRect',
  radius: 0,
  bounds,
  tintSlot: 0,
  samples: [{ timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 }],
};

/**
 * The sheen for frames `aspect` times taller than wide: the clip is stretched
 * over the frame, so its shear is what leans the band by `LEAN` on the canvas.
 */
function shimmer(aspect: number, index: number): CanvasAnimationClip {
  const shear = -LEAN * aspect;
  const from = -SHEEN;
  const to = SIZE - shear * SIZE;
  const durationMs = Math.round((to - from) / SPEED);
  const slice = (i: number): CanvasAnimationPrimitive => {
    const width = SHEEN / SLICES;
    const centre = (i + 0.5) / SLICES - 0.5;
    const opacity = 0.9 * Math.exp(-(centre * centre) / 0.06);
    return {
      kind: 'roundedRect',
      radius: 0,
      bounds: [i * width, 0, width, SIZE],
      tintSlot: 1,
      samples: [
        { timeMs: 0, transform: [1, 0, shear, 1, from, 0], opacity },
        { timeMs: durationMs, transform: [1, 0, shear, 1, to, 0], opacity },
      ],
    };
  };
  return {
    id: `import-skeleton-${index}`,
    durationMs,
    introDurationMs: 0,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: [base, ...Array.from({ length: SLICES }, (_, i) => slice(i))],
    reducedMotion: { primitives: [base] },
  };
}

/** The loading veil over a frame holding an import's place: grey, with a sheen. */
export const importSkeletonCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'import-skeleton:v2',
  sampleRateHz: 60,
  images: [],
  clips: ASPECTS.map(shimmer),
};

/** The clip whose sheen leans right on a `width` × `height` frame. */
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

/** Base grey, then the sheen, as straight RGBA. */
export const IMPORT_SKELETON_TINTS: readonly number[] = [
  0xecedf0ff, 0xfafbfcff,
];
