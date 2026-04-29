import type { Variable, VariableType, AnyToken, ResolvedValue } from '../types';
import { isCompositeType } from '../types';
import { parseSource } from '../source/parseSource';
import { evalSource, type EvalContext } from '../source/evalSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { isRGBA } from '@repo/paint';
import { resolveCompositeToken } from './composite';
import { applyColorModifier, makeEvalContext } from './modifier';

/**
 * Result of resolving a token — either a concrete ParsedLiteral (for
 * primitive tokens) or a composite resolved value.
 */
export type TokenResolveResult =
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
): TokenResolveResult {
  const ast = parseSource(source, type);
  const result = evalSource(ast, type, ctx);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, literal: result.value };
}

/**
 * Resolve a variable path from a flat context map.
 *
 * Handles cycle detection via a `visited` set. For composite tokens with
 * `parts`, delegates to `resolveCompositeToken`. For composite tokens with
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

  return resolveToken(variable.value, variable.type, context, branch);
}

/**
 * Resolve an AnyToken against a flat variable context.
 *
 * For composite tokens: dispatch to resolveCompositeToken.
 * For primitive tokens: use parseSource + evalSource, then apply modifier if present.
 */
export function resolveToken(
  token: AnyToken,
  type: VariableType,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): import('../types').ResolvedValue | undefined {
  const branch = visited ?? new Set<string>();

  if (isCompositeType(type)) {
    return resolveCompositeToken(token, type, context, branch);
  }

  // Primitive token
  const primitiveToken = token as { type: VariableType; source: string; modifier?: unknown };

  const evalCtx = makeEvalContextFromMap(context, branch);
  const result = resolveTokenSource(primitiveToken.source, type, evalCtx);
  if (!result.ok) return undefined;

  const literal = result.literal;

  // Apply color modifier if present
  if (primitiveToken.modifier && type === 'color' && literal.type === 'color') {
    const colorMod = primitiveToken.modifier as import('../types').ColorModifier;
    const modCtx = makeEvalContextFromMap(context, branch);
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
      return literal.value;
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

function makeEvalContextFromMap(
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
): EvalContext {
  return makeEvalContext(context, visited);
}

// Re-export makeEvalContext for use from composite.ts
export { makeEvalContext };

// Keep old name for backward compat — delegates to resolveToken
export function resolveValue(
  token: AnyToken,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): import('../types').ResolvedValue | undefined {
  // This is tricky — resolveValue used to take TypedValue which had `kind`,
  // but now takes AnyToken which has `type` + `source`. We need to know the
  // type to dispatch correctly. Infer from token.type.
  const type = token.type;
  return resolveToken(token, type, context, visited);
}
