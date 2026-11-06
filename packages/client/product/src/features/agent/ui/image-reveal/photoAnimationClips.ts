import type {
  CanvasAnimationClip,
  CanvasAnimationImage,
  CanvasAnimationPrimitive,
} from '@repo/renderer';
import gradient from './photo-loading-gradient.png?inline';

export const PHOTO_REVEAL_MS = 560;

export const photoLoadingImage: CanvasAnimationImage = {
  id: 'photo-loading-gradient',
  src: gradient,
  width: 96,
  height: 96,
  padding: 0,
};

const bounds = [0, 0, 96, 96] as const;
const transform = [1, 0, 0, 1, 0, 0] as const;
const pose = (timeMs: number, opacity: number) => ({
  timeMs,
  opacity,
  transform,
});
const image: CanvasAnimationPrimitive = {
  kind: 'image',
  bounds,
  tintSlot: 0,
  samples: [pose(0, 1)],
  variants: [
    {
      density: 1,
      imageId: photoLoadingImage.id,
      frames: [{ timeMs: 0, rect: bounds }],
    },
  ],
};

const base = {
  bounds,
  clip: null,
  space: 'world',
  fill: 'both',
  introDurationMs: 0,
} as const;

export const photoAnimationClips: readonly CanvasAnimationClip[] = [
  {
    ...base,
    id: 'photo-loading',
    loop: true,
    durationMs: 5600,
    primitives: [
      {
        ...image,
        samples: [
          pose(0, 1),
          pose(1400, 0.98),
          pose(2800, 0.96),
          pose(4200, 0.98),
          pose(5600, 1),
        ],
      },
    ],
    reducedMotion: { primitives: [image] },
  },
  {
    ...base,
    id: 'photo-reveal',
    loop: false,
    durationMs: PHOTO_REVEAL_MS,
    primitives: [
      {
        ...image,
        samples: [
          pose(0, 1),
          pose(140, 0.62),
          pose(280, 0.32),
          pose(420, 0.09),
          pose(PHOTO_REVEAL_MS, 0),
        ],
      },
    ],
    reducedMotion: { primitives: [] },
  },
];
