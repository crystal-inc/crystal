import { describe, expect, it } from 'vitest';
import {
  createPaintTypeSession,
  rememberPaint,
  transitionPaintType,
} from '../../src/color/paintTypeSession';
import type { GradientPaint, ImagePaint, SolidPaint } from '@repo/paint';

const editedGradient: GradientPaint = {
  type: 'linear-gradient',
  angle: 35,
  stops: [
    { id: 'first', position: 0, color: { r: 0.2, g: 0.3, b: 0.4, a: 1 } },
    {
      id: 'selected',
      position: 0.6,
      color: { r: 0.8, g: 0.1, b: 0.2, a: 0.7 },
    },
  ],
};

describe('transitionPaintType', () => {
  it('restores the edited gradient after Solid → Gradient → Solid → Gradient', () => {
    let session = createPaintTypeSession(editedGradient);
    const firstSolid = transitionPaintType({
      session,
      current: editedGradient,
      nextType: 'solid',
      selectedStopId: 'selected',
    });
    session = rememberPaint(firstSolid.session, {
      type: 'solid',
      color: { r: 0.1, g: 0.9, b: 0.5, a: 0.4 },
    });

    const firstGradient = transitionPaintType({
      session,
      current: { type: 'solid', color: { r: 0.1, g: 0.9, b: 0.5, a: 0.4 } },
      nextType: 'linear-gradient',
    });
    const secondSolid = transitionPaintType({
      session: firstGradient.session,
      current: firstGradient.paint,
      nextType: 'solid',
    });
    const secondGradient = transitionPaintType({
      session: secondSolid.session,
      current: secondSolid.paint,
      nextType: 'linear-gradient',
    });

    expect(secondGradient.paint).toEqual(editedGradient);
  });

  it('uses the selected gradient stop when no cached solid exists', () => {
    const result = transitionPaintType({
      session: createPaintTypeSession(editedGradient),
      current: editedGradient,
      nextType: 'solid',
      selectedStopId: 'selected',
    });

    expect(result.paint).toEqual({
      type: 'solid',
      color: { r: 0.8, g: 0.1, b: 0.2, a: 0.7 },
    });
  });

  it('preserves center and radius when changing radial ↔ diamond', () => {
    const radial: GradientPaint = {
      type: 'radial-gradient',
      center: { x: 0.2, y: 0.8 },
      radius: { x: 0.3, y: 0.7 },
      transform: [0, -1, 1, 1, 0, 0],
      stops: editedGradient.stops,
    };

    const diamond = transitionPaintType({
      session: createPaintTypeSession(radial),
      current: radial,
      nextType: 'diamond-gradient',
    });

    expect(diamond.paint).toEqual({
      type: 'diamond-gradient',
      center: { x: 0.2, y: 0.8 },
      radius: { x: 0.3, y: 0.7 },
      transform: [0, -1, 1, 1, 0, 0],
      stops: editedGradient.stops,
    });

    const radialAgain = transitionPaintType({
      session: diamond.session,
      current: diamond.paint,
      nextType: 'radial-gradient',
    });

    expect(radialAgain.paint).toEqual(radial);
  });

  it('preserves angle when changing linear ↔ angular', () => {
    const angular = transitionPaintType({
      session: createPaintTypeSession(editedGradient),
      current: editedGradient,
      nextType: 'angular-gradient',
    });

    expect(angular.paint).toEqual({
      type: 'angular-gradient',
      center: { x: 0.5, y: 0.5 },
      angle: 35,
      stops: editedGradient.stops,
    });

    const linearAgain = transitionPaintType({
      session: angular.session,
      current: angular.paint,
      nextType: 'linear-gradient',
    });

    expect(linearAgain.paint).toEqual(editedGradient);
  });

  it('does not carry transform geometry into an angle-only gradient', () => {
    const diamond: GradientPaint = {
      type: 'diamond-gradient',
      center: { x: 0.2, y: 0.8 },
      radius: { x: 0.3, y: 0.7 },
      transform: [0, -1, 1, 1, 0, 0],
      stops: editedGradient.stops,
    };

    const result = transitionPaintType({
      session: createPaintTypeSession(diamond),
      current: diamond,
      nextType: 'angular-gradient',
    });

    expect(result.paint).toEqual({
      type: 'angular-gradient',
      center: { x: 0.2, y: 0.8 },
      angle: 0,
      stops: editedGradient.stops,
    });
  });

  it('builds the same default gradient for the same solid input', () => {
    const solid: SolidPaint = {
      type: 'solid',
      color: { r: 0.1, g: 0.2, b: 0.3, a: 0.4 },
    };

    const first = transitionPaintType({
      session: createPaintTypeSession(solid),
      current: solid,
      nextType: 'linear-gradient',
    });
    const second = transitionPaintType({
      session: createPaintTypeSession(solid),
      current: solid,
      nextType: 'linear-gradient',
    });

    expect(first.paint).toEqual(second.paint);
  });
});

describe('rememberPaint', () => {
  it('replaces only the matching paint cache', () => {
    const solid: SolidPaint = {
      type: 'solid',
      color: { r: 0.1, g: 0.2, b: 0.3, a: 0.4 },
    };

    expect(
      rememberPaint(createPaintTypeSession(editedGradient), solid),
    ).toEqual({
      lastSolid: solid,
      lastGradient: editedGradient,
      lastImage: null,
    });
  });

  it('remembers an image without replacing the solid or gradient cache', () => {
    const image: ImagePaint = {
      type: 'image',
      imageHash: 'image-hash',
      scaleMode: 'fill',
    };

    expect(
      rememberPaint(createPaintTypeSession(editedGradient), image),
    ).toEqual({
      lastSolid: null,
      lastGradient: editedGradient,
      lastImage: image,
    });
  });
});
