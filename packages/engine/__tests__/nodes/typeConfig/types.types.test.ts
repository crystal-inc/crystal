import type { DirectCreationInteraction } from '../../../src/nodes/typeConfig/types';

const creationPropertyViewportBox = {
  kind: 'viewport-box',
  click: {
    size: { kind: 'creation-properties' },
    anchor: 'center',
  },
  drag: { geometry: 'bounds' },
} as const;

const frameInteraction: DirectCreationInteraction<'frame'> =
  creationPropertyViewportBox;
// @ts-expect-error Rect has no size-bearing creation properties.
const rectInteraction: DirectCreationInteraction<'rect'> =
  creationPropertyViewportBox;
// @ts-expect-error Text properties do not supply viewport-box width/height.
const textInteraction: DirectCreationInteraction<'text'> =
  creationPropertyViewportBox;

void frameInteraction;
void rectInteraction;
void textInteraction;
