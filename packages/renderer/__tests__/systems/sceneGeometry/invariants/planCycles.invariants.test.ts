import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createGeometryPlanCycleDetector } from '../../../../src/systems/sceneGeometry/planCycles';
import type { SceneGeometryPlan } from '../../../../src/systems/sceneGeometry/types';

const ids = fc.constantFrom('a', 'b', 'é', '中', '😀');
const scalar = fc.oneof(
  fc.integer({ min: -10, max: 10 }),
  fc.constantFrom(-0, NaN, Infinity),
);
const transform = fc.record({
  x: scalar,
  y: scalar,
  width: scalar,
  height: scalar,
  rotation: scalar,
  skew: fc.option(scalar, { nil: undefined }),
  flipHorizontal: fc.boolean(),
});
const plan = fc
  .uniqueArray(fc.tuple(ids, transform), {
    selector: ([id]) => id,
    maxLength: 5,
  })
  .map(
    (entries): SceneGeometryPlan =>
      new Map(entries.map(([id, transform]) => [id, { transform }])),
  );
const compareIds = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

// Independent fixed-field encoding of this arbitrary's transform schema;
// JSON itself defines zero/non-finite/undefined handling and escaping.
function reference(plan: SceneGeometryPlan): string {
  return JSON.stringify(
    [...plan]
      .sort(([a], [b]) => compareIds(a, b))
      .map(([id, patch]) => [
        id,
        {
          transform: {
            flipHorizontal: patch.transform?.flipHorizontal,
            height: patch.transform?.height,
            rotation: patch.transform?.rotation,
            skew: patch.transform?.skew,
            width: patch.transform?.width,
            x: patch.transform?.x,
            y: patch.transform?.y,
          },
        },
      ]),
  );
}

it.prop(
  [
    fc.array(plan, { minLength: 1, maxLength: 4 }),
    fc.array(fc.nat(100), { minLength: 1, maxLength: 12 }),
  ],
  { numRuns: 300 },
)(
  'preserves exact earliest cycle detection across size changes, reordered ids, optional fields and repeated states',
  (pool, slots) => {
    for (const deferred of [false, true]) {
      const detect = createGeometryPlanCycleDetector(compareIds, deferred);
      const seen = new Map<string, number>();
      const plans = [
        new Map<string, never>(),
        ...slots.map(
          (slot) => new Map([...pool[slot % pool.length]!].reverse()),
        ),
      ];
      for (const [pass, value] of plans.entries()) {
        const encoded = reference(value);
        const previous = seen.get(encoded);
        expect(detect(value, pass)).toBe(previous);
        if (previous === undefined) seen.set(encoded, pass);
      }
    }
  },
);
