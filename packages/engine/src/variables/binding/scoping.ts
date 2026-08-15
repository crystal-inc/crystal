import type { Variable } from '../types';
import type { BindingTarget } from './targets';
import { EXPECTED_TYPE_FOR_TEXT_FIELD } from './textFields';
import { COMPILED_TOKEN_REGISTRY } from '../../tokens/registry';
import { propertyTargetForBindingTarget } from '../../tokens/propertyContracts';
import { resolveEditDecision } from '../../nodes/propertySchema/accessors';
import type {
  EditDecision,
  EditTargetContext,
} from '../../nodes/propertySchema/types';
import { bindingTargetToPropertyTarget } from './targets';

/** Returns the variable type required for a given binding target */
export function expectedTypeForTarget(target: BindingTarget): string {
  switch (target.kind) {
    case 'transform':
      if (target.field === 'rotation') return 'number';
      if (
        target.field === 'width' ||
        target.field === 'height' ||
        target.field === 'minWidth' ||
        target.field === 'maxWidth' ||
        target.field === 'minHeight' ||
        target.field === 'maxHeight'
      ) {
        return 'sizing';
      }
      return 'spacing';
    case 'appearance':
      return 'opacity';
    case 'appearance-visibility':
      return 'boolean';
    case 'fill':
      return target.field === 'paint' ? 'color' : 'opacity';
    case 'stroke':
      if (target.field === 'paint') return 'color';
      if (target.field === 'width') return 'borderWidth';
      if (target.field === 'style') return 'string';
      return 'opacity';
    case 'effect':
      if (target.field === 'color') return 'color';
      if (target.field === 'type' || target.field === 'blendMode') {
        return 'string';
      }
      return 'spacing';
    case 'cornerRadius':
      return 'borderRadius';
    case 'text':
      return EXPECTED_TYPE_FOR_TEXT_FIELD[target.field];
    case 'layout':
      return 'spacing';
    case 'borderSide':
      return target.aspect === 'color' ? 'color' : 'borderWidth';
  }
}

export function canBindVariable(
  variable: Variable,
  target: BindingTarget,
): boolean {
  return (
    COMPILED_TOKEN_REGISTRY.byProperty
      .get(propertyTargetForBindingTarget(target))
      ?.includes(variable.type) ?? false
  );
}

export function resolveBindingEditDecision(
  target: BindingTarget,
  contexts: readonly EditTargetContext[],
): EditDecision {
  return resolveEditDecision({
    property: bindingTargetToPropertyTarget(target),
    targets: contexts,
  });
}
