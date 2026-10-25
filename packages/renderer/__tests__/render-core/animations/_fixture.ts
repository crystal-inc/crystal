import type { CanvasAnimationClip } from '../../../src/render-core/animations/types';
export const clip: CanvasAnimationClip = {
  id: 'fixture',
  durationMs: 650,
  introDurationMs: 650,
  loop: true,
  fill: 'both',
  space: 'screen',
  bounds: [0, 0, 8, 8],
  clip: null,
  primitives: [
    {
      kind: 'mask',
      bounds: [0, 0, 8, 8],
      tintSlot: 0,
      samples: [{ timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 }],
      variants: [
        {
          density: 2,
          imageId: 'atlas',
          frames: [{ timeMs: 0, rect: [2, 2, 16, 16] }],
        },
      ],
    },
  ],
  reducedMotion: { primitives: [] },
};
