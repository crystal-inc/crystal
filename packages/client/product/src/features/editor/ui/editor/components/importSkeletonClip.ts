import { cssToRgb24 } from '@repo/paint';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
  CanvasAnimationSample,
} from '@repo/renderer';
import { importSkeletonMaskImage } from './importSkeletonMask';

const SIZE = 100;
/** The sheen's width, as a share of the frame's (its soft core is half). */
const BAND = 40;
/** How far the sheen leans on the canvas: x moves back this much per unit down. */
const LEAN = 0.35;
/** A frame's look fades in this long when it first shows. */
export const IMPORT_SKELETON_FADE_MS = 400;
/** One pass of the sheen across the frame, eased in and out… */
export const IMPORT_SKELETON_SWEEP_MS = 1700;
/** …then a rest before the next one. */
export const IMPORT_SKELETON_PAUSE_MS = 900;
/** The look fades out this long once the content shows in its place. */
export const IMPORT_SKELETON_FADE_OUT_MS = 320;
/** Baked poses per second; render-core interpolates linearly between them. */
const SAMPLE_RATE_HZ = 60;
/** Frame proportions (height / width) a clip is drawn for; the nearest plays. */
const ASPECTS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;
const bounds = [0, 0, SIZE, SIZE] as const;
const still: CanvasAnimationSample['transform'] = [1, 0, 0, 1, 0, 0];

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOutSine = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;

/** Poses over `durationMs` from `startMs`: one per sample tick, and one at the end. */
function bake(
  startMs: number,
  durationMs: number,
  pose: (progress: number) => Omit<CanvasAnimationSample, 'timeMs'>,
): CanvasAnimationSample[] {
  const steps = Math.ceil((durationMs * SAMPLE_RATE_HZ) / 1000);
  return Array.from({ length: steps + 1 }, (_, i) => ({
    timeMs: startMs + (durationMs * i) / steps,
    ...pose(i / steps),
  }));
}

const base: CanvasAnimationPrimitive = {
  kind: 'roundedRect',
  radius: 0,
  bounds,
  tintSlot: 0,
  samples: bake(0, IMPORT_SKELETON_FADE_MS, (t) => ({
    transform: still,
    opacity: easeOutCubic(t),
  })),
};

/**
 * The look for frames `aspect` times taller than wide: the clip is stretched
 * over the frame, so its shear is what leans the band by `LEAN` on the canvas.
 * The band waits off the left edge through the fade-in, crosses the frame
 * eased in and out, and rests off the right edge until the loop brings it back.
 */
function shimmer(aspect: number, index: number): CanvasAnimationClip {
  const shear = -LEAN * aspect;
  const from = -BAND;
  const to = SIZE - shear * SIZE;
  const at = (x: number): Omit<CanvasAnimationSample, 'timeMs'> => ({
    transform: [1, 0, shear, 1, x, 0],
    opacity: 1,
  });
  const sheen: CanvasAnimationPrimitive = {
    kind: 'mask',
    bounds: [0, 0, BAND, SIZE],
    tintSlot: 1,
    samples: [
      { timeMs: 0, ...at(from) },
      ...bake(IMPORT_SKELETON_FADE_MS, IMPORT_SKELETON_SWEEP_MS, (t) =>
        at(from + (to - from) * easeInOutSine(t)),
      ),
    ],
    variants: [
      {
        density: 1,
        imageId: importSkeletonMaskImage.id,
        frames: [
          {
            timeMs: 0,
            rect: [
              0,
              0,
              importSkeletonMaskImage.width,
              importSkeletonMaskImage.height,
            ],
          },
        ],
      },
    ],
  };
  return {
    id: `import-skeleton-${index}`,
    durationMs: IMPORT_SKELETON_SWEEP_MS + IMPORT_SKELETON_PAUSE_MS,
    introDurationMs: IMPORT_SKELETON_FADE_MS,
    loop: true,
    fill: 'both',
    space: 'world',
    bounds,
    clip: bounds,
    primitives: [base, sheen],
    // Still: the frame's tone alone, no sheen and no fade.
    reducedMotion: {
      primitives: [
        { ...base, samples: [{ timeMs: 0, transform: still, opacity: 1 }] },
      ],
    },
  };
}

/** The loading veil over a frame holding an import's place: a tone, with a sheen. */
export const importSkeletonCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'import-skeleton:v4',
  sampleRateHz: SAMPLE_RATE_HZ,
  images: [importSkeletonMaskImage],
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

/**
 * The frame's tone, then the sheen's peak, as straight RGBA over the canvas
 * colour `surface`. Both are translucent, so they sit on any canvas colour:
 * on a light one a faint cool shade the sheen lifts back to the canvas, on a
 * dark one a faint lift the sheen brightens a little more.
 */
export function importSkeletonTints(surface: string): readonly number[] {
  const rgb = cssToRgb24(surface);
  const channel = (shift: number) => {
    const c = ((rgb >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
  return luminance > 0.18 ? [0x0f13200e, 0xffffffb3] : [0xffffff0f, 0xffffff14];
}
