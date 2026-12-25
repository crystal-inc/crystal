import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  MAX_PROTOTYPE_DELAY_MS,
  MAX_PROTOTYPE_DURATION_MS,
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  PROTOTYPE_DIRECTIONS,
  PROTOTYPE_EASINGS,
  PROTOTYPE_OVERLAY_POSITIONS,
  PROTOTYPE_TRANSITION_KINDS,
  remapPrototypeTargets,
  repairPrototypeComponent,
} from '../../../src/nodes/prototype';

const id = fc.oneof(
  fc.constantFrom('a', 'b', 'c', ''),
  fc.string({ maxLength: 4 }),
);
const duration = fc.oneof(
  fc.integer({ min: -100, max: MAX_PROTOTYPE_DURATION_MS + 100 }),
  fc.constant(Number.NaN),
);
const transition = fc.record(
  {
    kind: fc.oneof(
      fc.constantFrom(...PROTOTYPE_TRANSITION_KINDS),
      fc.string({ maxLength: 3 }),
    ),
    direction: fc.constantFrom(...PROTOTYPE_DIRECTIONS),
    durationMs: duration,
    easing: fc.constantFrom(...PROTOTYPE_EASINGS),
  },
  { requiredKeys: ['kind', 'durationMs', 'easing'] },
);
const action = fc.oneof(
  fc.record({ kind: fc.constant('navigate'), frameId: id, transition }),
  fc.record({ kind: fc.constantFrom('back', 'close-overlay') }),
  fc.record({
    kind: fc.constant('open-overlay'),
    frameId: id,
    position: fc.constantFrom(...PROTOTYPE_OVERLAY_POSITIONS),
    closeOnOutsideClick: fc.boolean(),
    transition,
  }),
  fc.anything(),
);
const trigger = fc.oneof(
  fc.constant({ kind: 'click' }),
  fc.record({
    kind: fc.constant('after-delay'),
    delayMs: fc.integer({ min: -10, max: MAX_PROTOTYPE_DELAY_MS + 10 }),
  }),
  fc.anything(),
);
const interaction = fc.oneof(fc.record({ id, trigger, action }), fc.anything());
const component = fc.oneof(
  fc.record(
    {
      interactions: fc.array(interaction, {
        maxLength: MAX_PROTOTYPE_INTERACTIONS_PER_NODE + 3,
      }),
      flowStart: fc.oneof(
        fc.record({ name: fc.string({ maxLength: 90 }) }),
        fc.anything(),
      ),
    },
    { requiredKeys: [] },
  ),
  fc.anything(),
);

describe('prototype component validation invariants', () => {
  it.prop([component])(
    'never throws and always lands on a canonical fixpoint',
    (value) => {
      const { component: repaired } = repairPrototypeComponent(value);
      if (repaired === null) return;
      const again = repairPrototypeComponent(repaired);
      expect(again.repairs).toEqual([]);
      expect(again.component).toEqual(repaired);
      expect(repaired.interactions.length).toBeLessThanOrEqual(
        MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
      );
      expect(new Set(repaired.interactions.map((i) => i.id)).size).toBe(
        repaired.interactions.length,
      );
      expect(JSON.parse(JSON.stringify(repaired))).toEqual(repaired);
    },
  );

  it.prop([component, fc.string({ minLength: 1, maxLength: 4 })])(
    'remapping targets keeps a component canonical',
    (value, replacement) => {
      const { component: repaired } = repairPrototypeComponent(value);
      if (repaired === null) return;
      const remapped = remapPrototypeTargets(repaired, () => replacement);
      expect(repairPrototypeComponent(remapped).repairs).toEqual([]);
    },
  );
});
