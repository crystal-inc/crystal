import type { Variable, VariableType, AnyVariableValue, ResolvedValue } from '../types';
import { isCompositeType } from '../helpers';
import { parseSource } from '../source/parseSource';
import { evalSource, type EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { isRGBA } from '@repo/paint';
import { resolveCompositeVariableValue } from './composite';
import { applyColorModifier } from './modifier';
import { makeEvalContext } from './context';
import { narrowDimension } from '../narrowing';

/**
 * Result of resolving a token — either a concrete ParsedLiteral (for
 * primitive tokens) or a composite resolved value.
 */
type VariableValueResolveResult =
  | { ok: true; literal: ParsedLiteral }
  | { ok: false; error: string };

/**
 * Resolve a primitive token's source string to a concrete ParsedLiteral.
 *
 * Handles references, expressions, and literals via parseSource + evalSource.
 * Cycle detection is done via the `visited` set in the EvalContext.
 */
export function resolveTokenSource(
  source: string,
  type: VariableType,
  ctx: EvalContext,
): VariableValueResolveResult {
  const ast = parseSource(source, type);
  const result = evalSource(ast, type, ctx);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, literal: result.value };
}

/**
 * Resolve a variable path from a flat context map.
 *
 * Handles cycle detection via a `visited` set. For composite tokens with
 * `parts`, delegates to `resolveCompositeVariableValue`. For composite tokens with
 * a `source`, resolves the source first then delegates.
 *
 * Returns undefined on cycle, missing path, or resolution failure.
 */
export function resolveFromContext(
  path: string,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): import('../types').ResolvedValue | undefined {
  if (visited?.has(path)) return undefined; // genuine cycle detected
  const branch = new Set(visited);
  branch.add(path);

  const variable = context.get(path);
  if (!variable) return undefined;

  return resolveVariableValue(variable.value, variable.type, context, branch);
}

/**
 * Resolve an AnyVariableValue against a flat variable context.
 *
 * For composite tokens: dispatch to resolveCompositeVariableValue.
 * For primitive tokens: use parseSource + evalSource, then apply modifier if present.
 */
export function resolveVariableValue(
  value: AnyVariableValue,
  type: VariableType,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): import('../types').ResolvedValue | undefined {
  const branch = visited ?? new Set<string>();

  if (isCompositeType(type)) {
    return resolveCompositeVariableValue(value, type, context, branch);
  }

  // Primitive value
  const primitiveToken = value as { type: VariableType; source: string; modifier?: unknown };

  const evalCtx = makeEvalContext(context, branch);
  const result = resolveTokenSource(primitiveToken.source, type, evalCtx);
  if (!result.ok) return undefined;

  const literal = result.literal;

  // Apply color modifier if present
  if (primitiveToken.modifier && type === 'color' && literal.type === 'color') {
    const colorMod = primitiveToken.modifier as import('../types').ColorModifier;
    const modCtx = makeEvalContext(context, branch);
    const modified = applyColorModifier(literal.rgba, colorMod, modCtx);
    return modified;
  }

  // Convert ParsedLiteral to ResolvedValue
  return literalToResolvedValue(literal);
}

/**
 * Convert a ParsedLiteral to a ResolvedValue (the old output type).
 * Used as the bridge between the new source-string world and
 * any consumer still working with ResolvedValue.
 */
export function literalToResolvedValue(
  literal: ParsedLiteral,
): import('../types').ResolvedValue {
  switch (literal.type) {
    case 'dimension':
      // rem/em → multiply by baseFontSize, % → divide by 100, px/null → as-is.
      return narrowDimension(literal);
    case 'color':
      return literal.rgba;
    case 'boolean':
      return literal.value;
    case 'fontWeight':
      return literal.value;
    case 'string':
      return literal.value;
  }
}

/**
 * Convert a primitive ResolvedValue back to a ParsedLiteral for writing to
 * the scene graph. Composite / array values return `null` — only primitive
 * scalars (number, boolean, RGBA, string) are supported.
 *
 * Numbers are wrapped as dimension literals with `unit: 'px'` since by the
 * time `resolve*` returns a number it has already been converted to px.
 */
export function resolvedValueToParsedLiteral(value: ResolvedValue): ParsedLiteral | null {
  if (isRGBA(value)) return { type: 'color', rgba: value };
  if (typeof value === 'number') return { type: 'dimension', value, unit: 'px' };
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'string') return { type: 'string', value };
  return null; // composite / string[] — not writable as a single literal
}


