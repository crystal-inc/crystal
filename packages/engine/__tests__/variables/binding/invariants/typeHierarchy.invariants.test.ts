/**
 * Property-based invariants for hierarchy-aware variable binding.
 *
 * Properties under test (over a fixed list of representative BindingTargets):
 *   - A general `number` variable binds to a target IFF the target's expected
 *     type is `number` OR is one of number's hierarchy children. It never binds
 *     to a non-numeric slot (color / boolean / string).
 *   - Every specific type in `GENERAL_TYPE_CHILDREN.number` (sizing, spacing,
 *     opacity, …) binds to a target IFF that specific type IS exactly the
 *     target's expected type — specific types never widen across siblings.
 */
import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { canBindVariable, expectedTypeForTarget } from '../../../../src/variables/binding/scoping';
import { GENERAL_TYPE_CHILDREN } from '../../../../src/variables/typeHierarchy';
import type { Variable } from '../../../../src/variables/types';
import type { BindingTarget } from '../../../../src/variables/binding/targets';

function makeVar(type: string): Variable {
  return { name: 't', type: type as Variable['type'], value: {} as Variable['value'] };
}

// Representative targets spanning every expected-type bucket the resolver emits.
const TARGETS: readonly BindingTarget[] = [
  { kind: 'transform', field: 'width' },               // sizing
  { kind: 'transform', field: 'height' },              // sizing
  { kind: 'transform', field: 'x' },                   // spacing
  { kind: 'transform', field: 'y' },                   // spacing
  { kind: 'transform', field: 'rotation' },            // number
  { kind: 'cornerRadius', field: 'all' },              // borderRadius
  { kind: 'stroke', strokeKey: 's1', field: 'width' }, // borderWidth
  { kind: 'text', field: 'fontSize' },                 // fontSize
  { kind: 'text', field: 'lineHeight' },               // lineHeight
  { kind: 'text', field: 'letterSpacing' },            // letterSpacing
  { kind: 'text', field: 'paragraphSpacing' },         // paragraphSpacing
  { kind: 'effect', effectKey: 'e1', field: 'radius' },// spacing
  { kind: 'appearance', field: 'opacity' },            // opacity
  { kind: 'appearance-visibility' },                   // boolean
  { kind: 'fill', fillKey: 'f1', field: 'paint' },     // color
  { kind: 'text', field: 'content' },                  // string
];

const arbTarget = fc.constantFrom(...TARGETS);

const numberChildren = GENERAL_TYPE_CHILDREN.number ?? new Set<string>();
const arbSpecificNumericType = fc.constantFrom(...numberChildren);

describe('type-hierarchy binding invariants', () => {
  it.prop([arbTarget])(
    'general number binds IFF expected type is number or a number child',
    (target) => {
      const expected = expectedTypeForTarget(target);
      const shouldBind = expected === 'number' || numberChildren.has(expected);
      expect(canBindVariable(makeVar('number'), target)).toBe(shouldBind);
    },
  );

  it.prop([arbSpecificNumericType, arbTarget])(
    'a specific numeric type binds IFF it exactly matches the expected type (never widens)',
    (specific, target) => {
      const expected = expectedTypeForTarget(target);
      // 'opacity' is a real expected type; the dimension subtypes are all
      // exact-match expected types too. Specific never widens to a sibling.
      expect(canBindVariable(makeVar(specific), target)).toBe(specific === expected);
    },
  );
});
