import type { DirectCreationInteraction } from '../../../src/nodes/typeConfig/types';

export const RESPONSIVE_VIEWPORT_BOX_100 = {
  kind: 'viewport-box',
  click: {
    size: {
      kind: 'responsive-max',
      maxSize: { width: 100, height: 100 },
    },
    anchor: 'center',
  },
  drag: { geometry: 'bounds', captureContainedSiblings: false },
} as const satisfies DirectCreationInteraction;

export const FRAME_CREATION_PROPERTY_VIEWPORT_BOX = {
  kind: 'viewport-box',
  click: {
    size: { kind: 'creation-properties' },
    anchor: 'center',
  },
  drag: { geometry: 'bounds', captureContainedSiblings: true },
} as const satisfies DirectCreationInteraction<'frame'>;
