import { expect, it } from 'vitest';
import type { GradientPaint } from '@repo/paint';
import { paintToCss } from '../../src/color/paintToCss';

const stops = [
  { id: 'only', position: 0.4, color: { r: 1, g: 0, b: 0, a: 0.4 } },
];
const gradients: GradientPaint[] = [
  { type: 'linear-gradient', angle: 30, stops },
  {
    type: 'radial-gradient',
    center: { x: 0.5, y: 0.5 },
    radius: { x: 0.5, y: 0.5 },
    stops,
  },
  { type: 'angular-gradient', angle: 30, center: { x: 0.5, y: 0.5 }, stops },
  {
    type: 'diamond-gradient',
    center: { x: 0.5, y: 0.5 },
    radius: { x: 0.5, y: 0.5 },
    stops,
  },
];

it.each(gradients)(
  'previews a single-stop $type as its solid color without changing its model',
  (paint) => {
    expect(paintToCss(paint)).toBe('rgba(255, 0, 0, 0.4)');
    expect(paint.stops).toBe(stops);
    expect(paint.stops).toHaveLength(1);
  },
);

it('renders a program paint as a neutral placeholder', () => {
  expect(
    paintToCss({ type: 'program', programId: 'p', inputs: {} }),
  ).toBe('#888');
});
