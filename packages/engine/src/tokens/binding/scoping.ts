import type { Token } from '../types';
import type { BindingTarget } from './targets';
import type { TokenSourceGrammar } from '../source/literalParsers';
import { EXPECTED_TYPE_FOR_TEXT_FIELD } from './textFields';
import { COMPILED_TOKEN_REGISTRY } from '../registry';
import { propertyTargetForBindingTarget } from '../propertyContracts';
import { resolveEditDecision } from '../../nodes/propertySchema/accessors';
import type {
  EditDecision,
  EditTargetContext,
} from '../../nodes/propertySchema/types';
import { bindingTargetToPropertyTarget } from './targets';

/**
 * The literal grammar a binding target's authored source is read with.
 *
 * A GRAMMAR, not a Token type: `appearance.visible` reads booleans and
 * Stroke's `style` reads a keyword, yet neither has a Token type any more, so
 * a reference there has nothing to point at even though a literal still does.
 */
export function expectedTypeForTarget(
  target: BindingTarget,
): TokenSourceGrammar {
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
      if (target.field === 'width') return 'strokeWidth';
      if (target.field === 'style') return 'keyword';
      return 'opacity';
    case 'effect':
      if (target.field === 'color') return 'color';
      if (target.field === 'type' || target.field === 'blendMode') {
        return 'keyword';
      }
      return 'spacing';
    case 'cornerRadius':
      return 'borderRadius';
    case 'text':
      return EXPECTED_TYPE_FOR_TEXT_FIELD[target.field] ?? 'keyword';
    case 'layout':
      return 'spacing';
    case 'borderSide':
      return target.aspect === 'color' ? 'color' : 'strokeWidth';
  }
}

export function canBindToken(
  token: Token,
  target: BindingTarget,
): boolean {
  return (
    COMPILED_TOKEN_REGISTRY.byProperty
      .get(propertyTargetForBindingTarget(target))
      ?.includes(token.type) ?? false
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
