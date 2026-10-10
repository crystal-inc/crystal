import { expect, it } from 'vitest';
import { createGeometryPlanCycleDetector } from '../../../src/systems/sceneGeometry/planCycles';
import type { SceneGeometryPlan } from '../../../src/systems/sceneGeometry/types';

const compareIds = (left: string, right: string) => left.localeCompare(right);
const geometry = { x: 0, y: 0, width: 10, height: 10, rotation: 0 };
const plan = (x: number): SceneGeometryPlan =>
  new Map([['child', { transform: { ...geometry, x } }]]);

it.each([false, true])(
  'detects exact periods and the first repeated pass (deferred: %s)',
  (deferred) => {
    const detect = createGeometryPlanCycleDetector(compareIds, deferred);
    expect(detect(new Map(), 0)).toBeUndefined();
    expect(detect(plan(10), 1)).toBeUndefined();
    expect(
      detect(
        new Map([
          ['child', { transform: { ...geometry, x: 20 } }],
          ['other', { transform: { ...geometry, y: 30 } }],
        ]),
        2,
      ),
    ).toBeUndefined();
    expect(detect(plan(11), 3)).toBeUndefined();
    expect(detect(plan(10), 4)).toBe(1);
    expect(detect(new Map(), 5)).toBe(0);
  },
);

it('defers serialization while no predecessor can have the same number of entries', () => {
  let reads = 0;
  const transform = {
    ...geometry,
    get x() {
      reads += 1;
      return 12;
    },
  };
  const detect = createGeometryPlanCycleDetector(compareIds, true);
  expect(detect(new Map(), 0)).toBeUndefined();
  expect(detect(new Map([['first', { transform }]]), 1)).toBeUndefined();
  expect(
    detect(
      new Map([
        ['first', { transform }],
        ['second', { transform }],
      ]),
      2,
    ),
  ).toBeUndefined();
  expect(reads).toBe(0);
  expect(
    detect(new Map([['first', { transform: { ...geometry, x: 12 } }]]), 3),
  ).toBe(1);
  expect(reads).toBe(1);
});

it('keeps an eager snapshot for extension stages that mutate a prior patch', () => {
  const detect = createGeometryPlanCycleDetector(compareIds, false);
  const mutable = { transform: { ...geometry, x: 10 } };
  expect(detect(new Map([['child', mutable]]), 1)).toBeUndefined();
  mutable.transform.x = 20;
  expect(detect(plan(10), 2)).toBe(1);
  expect(detect(plan(20), 3)).toBeUndefined();
});
