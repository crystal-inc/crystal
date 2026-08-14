import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  TOKEN_DOMAIN,
  propertyTargetForBindingTarget,
} from '@repo/engine/tokens';
import { canBindVariable } from '../../../../src/variables/binding/scoping';
import type { Variable, VariableType } from '../../../../src/variables/types';
import type { BindingTarget } from '../../../../src/variables/binding/targets';

function makeVar(type: VariableType): Variable {
  return { name: 't', type, value: {} as Variable['value'] };
}

const TARGETS: readonly BindingTarget[] = [
  { kind: 'transform', field: 'width' },
  { kind: 'transform', field: 'height' },
  { kind: 'transform', field: 'x' },
  { kind: 'transform', field: 'y' },
  { kind: 'transform', field: 'rotation' },
  { kind: 'cornerRadius', field: 'all' },
  { kind: 'stroke', strokeKey: 's1', field: 'width' },
  { kind: 'text', field: 'fontSize' },
  { kind: 'text', field: 'lineHeight' },
  { kind: 'text', field: 'letterSpacing' },
  { kind: 'text', field: 'paragraphSpacing' },
  { kind: 'text', field: 'paragraphIndent' },
  { kind: 'effect', effectKey: 'e1', field: 'radius' },
  { kind: 'appearance', field: 'opacity' },
  { kind: 'appearance-visibility' },
  { kind: 'fill', fillKey: 'f1', field: 'paint' },
  { kind: 'text', field: 'content' },
];

const arbTarget = fc.constantFrom(...TARGETS);
const arbType = fc.constantFrom(...TOKEN_DOMAIN.types.map(({ type }) => type));

describe('registry-derived binding invariants', () => {
  it('canBindVariable agrees with the sole appliesTo catalog for every generated pair', () => {
    fc.assert(
      fc.property(arbType, arbTarget, (type, target) => {
        const property = propertyTargetForBindingTarget(target);
        const advertised =
          TOKEN_DOMAIN.forProperty(property)?.types.includes(type) ?? false;
        expect(canBindVariable(makeVar(type), target)).toBe(advertised);
      }),
    );
  });

  it('Number and Dimension both preserve canonical Width/Height compatibility', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('number', 'dimension'),
        fc.constantFrom('width', 'height'),
        (type, field) => {
          expect(
            canBindVariable(makeVar(type), { kind: 'transform', field }),
          ).toBe(true);
        },
      ),
    );
  });
});
