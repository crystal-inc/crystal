import type { ConstraintsComponent, ConstraintValue } from '../nodes/types';
import { SceneSchemaError } from './errors';

const CONSTRAINT_VALUES: ReadonlySet<unknown> = new Set<ConstraintValue>([
  'min',
  'max',
  'center',
  'stretch',
  'scale',
]);

export function decodeCanonicalConstraints(
  horizontal: unknown,
  vertical: unknown,
): ConstraintsComponent {
  const invalidFields: Array<'horizontal' | 'vertical'> = [];
  if (!CONSTRAINT_VALUES.has(horizontal)) invalidFields.push('horizontal');
  if (!CONSTRAINT_VALUES.has(vertical)) invalidFields.push('vertical');
  if (invalidFields.length > 0) {
    throw new SceneSchemaError({
      kind: 'InvalidComponentFields',
      component: 'constraints',
      fields: Object.freeze(invalidFields),
    });
  }
  return {
    horizontal: horizontal as ConstraintValue,
    vertical: vertical as ConstraintValue,
  };
}
