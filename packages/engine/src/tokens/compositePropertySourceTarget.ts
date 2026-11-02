import { effectTargetIndex } from './effectTargetIndex';
import type { BaseNode } from '../nodes/types';
import { canNodeTypeCarryComponent } from '../nodes/typeConfig/accessors';
import type { BindingTarget } from './binding/targets';
import type { TokenType } from './types';
import { TOKEN_DOMAIN } from './TokenDomain';
import {
  propertyContractForSourceTarget,
  type CompositePropertySourceTarget,
} from './propertyContracts';

/** Registry-derived canonical source target for a composite Token type. */
export function compositePropertySourceTargetForToken(
  type: TokenType,
): CompositePropertySourceTarget | null {
  const definition = TOKEN_DOMAIN.types.find(
    (candidate) => candidate.type === type,
  );
  if (definition?.value.kind !== 'composite') return null;
  for (const property of definition.appliesTo) {
    if (
      property !== 'text.typography' &&
      property !== 'effect.all' &&
      property !== 'border.all'
    ) {
      continue;
    }
    const target = { kind: 'composite' as const, property };
    if (propertyContractForSourceTarget(target).source?.kind === 'composite') {
      return target;
    }
  }
  return null;
}

/** Recover composite ownership from one persisted selector leg. */
export function compositePropertySourceTargetForBinding(
  binding: BindingTarget,
): CompositePropertySourceTarget | null {
  if (binding.kind === 'text') {
    return { kind: 'composite', property: 'text.typography' };
  }
  if (binding.kind === 'stroke') {
    return { kind: 'composite', property: 'border.all' };
  }
  if (binding.kind === 'effect') {
    return {
      kind: 'composite',
      property: 'effect.all',
      effectKey: binding.effectKey,
      ...(binding.itemIndex === undefined
        ? {}
        : { itemIndex: binding.itemIndex }),
    };
  }
  return null;
}

/** Shape-only preflight; full source validation remains in preparePropertySource. */
export function nodeAcceptsCompositePropertySource(
  node: BaseNode,
  target: CompositePropertySourceTarget,
): boolean {
  if (target.property === 'text.typography') {
    return node.components.text !== undefined;
  }
  if (target.property === 'border.all') {
    return (node.components.strokes?.strokes.length ?? 0) > 0;
  }
  if (target.property !== 'effect.all') return false;
  return (
    canNodeTypeCarryComponent(node.type, 'effects') &&
    ((target.effectKey === undefined && target.itemIndex === undefined) ||
      effectTargetIndex(node.components.effects?.effects ?? [], target) >= 0)
  );
}
