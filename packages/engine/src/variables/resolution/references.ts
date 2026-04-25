import { isRGBA, type RGBA } from '@repo/paint';
import {
  isCompositeType,
  type Variable,
  type TypedValue,
  type VariableType,
  type ResolvedValue,
} from '../types';
import { evaluateExpression } from './expression';
import { resolveComposite } from './composite';
import { applyColorOperation } from './modifier';

/**
 * Resolve a TypedValue against a flat variable context.
 *
 * - `raw` values pass through directly (for atomic types).
 * - `reference` values are looked up recursively via the context.
 * - `expression` values are evaluated, resolving `{refs}` from context.
 *
 * Does NOT handle composite raw values — those must be resolved via
 * `resolveComposite` (called by `resolveFromContext` when it detects
 * a composite variable type).
 */
export function resolveValue(
  value: TypedValue<VariableType>,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedValue | undefined {
  switch (value.kind) {
    case 'raw':
      // ResolvedValueFor<T> ⊆ ResolvedValue but TS can't prove it via conditional types
      return value.value as ResolvedValue;

    case 'reference':
      return resolveFromContext(value.path, context, visited);

    case 'expression': {
      const v = visited ?? new Set<string>();
      const result = evaluateExpression(value.expr, (refPath) => {
        const resolved = resolveFromContext(refPath, context, v);
        return typeof resolved === 'number' ? resolved : undefined;
      });
      return result;
    }

    case 'modifier': {
      // Resolve the base color. Must be a TypedValue<'color'>.
      const baseResolved = resolveValue(value.base, context, visited);
      if (!isRGBA(baseResolved)) return undefined;

      // Resolve the amount (a TypedValue<'number'>).
      const amountResolved = resolveValue(value.operation.amount, context, visited);
      if (typeof amountResolved !== 'number') return undefined;

      // For mix, also resolve mixWith.
      let mixWith: RGBA | undefined;
      if (value.operation.type === 'mix') {
        const mw = resolveValue(value.operation.mixWith, context, visited);
        if (!isRGBA(mw)) return undefined;
        mixWith = mw;
      }

      return applyColorOperation(baseResolved, value.operation, amountResolved, mixWith);
    }
  }
}

/**
 * Resolve a variable path from a flat context map.
 *
 * Handles cycle detection via a `visited` set. For composite variable
 * types with raw values, delegates to `resolveComposite` to resolve
 * nested TypedValue fields.
 *
 * Cycle-detection invariant: the `visited` set represents the chain from
 * the resolution root down to the current node. We snapshot it on every
 * recursive call so that sibling branches (two composite fields, two
 * expression operands, base vs mixWith on a modifier) don't pollute each
 * other's chains. Without this snapshot, any two siblings that reference
 * the same variable would trigger a false cycle on the second sibling.
 */
export function resolveFromContext(
  path: string,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedValue | undefined {
  if (visited?.has(path)) return undefined; // genuine cycle detected
  const branch = new Set(visited);
  branch.add(path);

  const variable = context.get(path);
  if (!variable) return undefined;

  if (isCompositeType(variable.type) && variable.value.kind === 'raw') {
    return resolveComposite(variable.type, variable.value.value, context, branch);
  }

  return resolveValue(variable.value, context, branch);
}
