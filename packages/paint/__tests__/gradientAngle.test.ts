import { describe, expect, it } from 'vitest';
import {
  cssDegreesFromModelAngle,
  modelAngleFromCssDegrees,
} from '../src/gradientAngle';

describe('linear gradient angles in CSS degrees', () => {
  it.each([
    [0, 90], // left → right is CSS "to right"
    [90, 180], // top → bottom is CSS "to bottom"
    [180, 270],
    [270, 0],
    [315, 45],
  ])('model %d shows as %d', (model, css) => {
    expect(cssDegreesFromModelAngle('linear-gradient', model)).toBe(css);
    expect(modelAngleFromCssDegrees('linear-gradient', css)).toBe(model);
  });

  it.each([0, 1, 45.5, 89, 90, 0.1, 123.4567, 359, 359.9999])(
    'round-trips %d exactly',
    (model) => {
      const css = cssDegreesFromModelAngle('linear-gradient', model);
      expect(modelAngleFromCssDegrees('linear-gradient', css)).toBe(model);
      expect(
        cssDegreesFromModelAngle(
          'linear-gradient',
          modelAngleFromCssDegrees('linear-gradient', model),
        ),
      ).toBe(model);
    },
  );

  it('wraps into [0, 360)', () => {
    expect(modelAngleFromCssDegrees('linear-gradient', 360)).toBe(270);
    expect(modelAngleFromCssDegrees('linear-gradient', 450)).toBe(0);
    expect(modelAngleFromCssDegrees('linear-gradient', -90)).toBe(180);
    expect(modelAngleFromCssDegrees('linear-gradient', -810)).toBe(180);
    expect(cssDegreesFromModelAngle('linear-gradient', 270)).toBe(0);
    expect(Object.is(modelAngleFromCssDegrees('linear-gradient', 90), 0)).toBe(
      true,
    );
  });
});

describe('angular gradient angles in CSS degrees', () => {
  it('equal the model angle: conic "from" starts at 12 o’clock, clockwise', () => {
    for (const angle of [0, 45, 90, 359]) {
      expect(cssDegreesFromModelAngle('angular-gradient', angle)).toBe(angle);
      expect(modelAngleFromCssDegrees('angular-gradient', angle)).toBe(angle);
    }
  });

  it('wraps into [0, 360)', () => {
    expect(modelAngleFromCssDegrees('angular-gradient', 360)).toBe(0);
    expect(modelAngleFromCssDegrees('angular-gradient', -45)).toBe(315);
  });
});
