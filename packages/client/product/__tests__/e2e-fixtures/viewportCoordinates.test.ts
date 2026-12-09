import { describe, expect, it } from 'vitest';

import { surfaceViewportForReservedCanvas } from '@/features/e2e-fixtures/viewportCoordinates';

describe('E2E reserved-canvas viewport coordinates', () => {
  it('offsets logical pan into the full-window renderer surface', () => {
    expect(
      surfaceViewportForReservedCanvas(
        { x: 40, y: 20, scale: 0.5 },
        { x: 240, y: 42, width: 948, height: 752 },
      ),
    ).toEqual({ x: 280, y: 62, scale: 0.5 });
  });

  it('gives the same camera whether or not a space is docked beside the canvas', () => {
    // The reserved canvas is what the shell laid out, so it does not move when
    // a space opens into the row — which is the whole point: a scenario asked
    // for twice in one session has to be prepared the same way twice.
    const reserved = { x: 6, y: 42, width: 1188, height: 639 };

    expect(
      surfaceViewportForReservedCanvas({ x: 0, y: 0, scale: 1 }, reserved),
    ).toEqual({ x: 6, y: 42, scale: 1 });
  });
});
