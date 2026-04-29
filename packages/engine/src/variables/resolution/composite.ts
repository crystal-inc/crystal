import type {
  Variable,
  CompositeVariableType,
  ResolvedValue,
  ResolvedTypographyValue,
  ResolvedBoxShadowValue,
  ResolvedBorderValue,
  AnyToken,
  TypographyParts,
  BorderParts,
  BoxShadowPart,
} from '../types';
import type { EvalContext } from '../source/evalSource';
import { resolveTokenSource, makeEvalContext, literalToResolvedValue } from './references';
import { parseSource } from '../source/parseSource';

/**
 * Resolve a composite token (typography/border/boxShadow) against a context.
 *
 * Two shapes:
 * 1. `{ source: "{path}" }` — the whole composite is a reference. Resolve the
 *    source first (must be a reference to another composite of the same type),
 *    then use that variable's parts.
 * 2. `{ parts: { ... } }` — flat string parts, each part resolved independently.
 */
export function resolveCompositeToken(
  token: AnyToken,
  type: CompositeVariableType,
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
): ResolvedValue | undefined {
  const compositeToken = token as { type: CompositeVariableType; source?: string; parts?: unknown };

  if (compositeToken.source !== undefined) {
    // Composite-as-reference: the source is "{path}" or similar.
    // Resolve by looking up the referenced variable.
    const ast = parseSource(compositeToken.source, 'string');
    if (ast.kind !== 'reference') return undefined;
    const refPath = ast.path as string;
    if (visited.has(refPath)) return undefined;
    const branch = new Set(visited);
    branch.add(refPath);
    const refVar = context.get(refPath);
    if (!refVar || refVar.type !== type) return undefined;
    return resolveCompositeToken(refVar.value, type, context, branch);
  }

  if (compositeToken.parts === undefined) return undefined;

  const ctx = makeEvalContext(context, visited);

  switch (type) {
    case 'typography':
      return resolveTypographyParts(compositeToken.parts as TypographyParts, ctx);
    case 'boxShadow': {
      const parts = compositeToken.parts as BoxShadowPart | BoxShadowPart[];
      return resolveBoxShadowParts(parts, ctx);
    }
    case 'border':
      return resolveBorderParts(compositeToken.parts as BorderParts, ctx);
    default:
      return undefined;
  }
}

// --- Part resolvers ---

function resolvePartAsNumber(
  src: string | undefined,
  type: import('../types').VariableType,
  ctx: EvalContext,
): number | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, type, ctx);
  if (!result.ok) return undefined;
  const lit = result.literal;
  if (lit.type !== 'dimension') return undefined;
  return lit.value;
}

function resolvePartAsString(
  src: string | undefined,
  type: import('../types').VariableType,
  ctx: EvalContext,
): string | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, type, ctx);
  if (!result.ok) return undefined;
  const resolved = literalToResolvedValue(result.literal);
  return typeof resolved === 'string' ? resolved : String(resolved);
}

function resolvePartAsColor(
  src: string | undefined,
  ctx: EvalContext,
): import('@repo/paint').RGBA | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, 'color', ctx);
  if (!result.ok) return undefined;
  if (result.literal.type !== 'color') return undefined;
  return result.literal.rgba;
}

function resolvePartAsNumberOrString(
  src: string | undefined,
  type: import('../types').VariableType,
  ctx: EvalContext,
): number | string | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, type, ctx);
  if (!result.ok) return undefined;
  const lit = result.literal;
  if (lit.type === 'dimension') return lit.value;
  if (lit.type === 'fontWeight') return lit.value;
  if (lit.type === 'string') return lit.value;
  return undefined;
}

function resolvePartAsStringOrArray(
  src: string | undefined,
  ctx: EvalContext,
): string | string[] | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, 'fontFamily', ctx);
  if (!result.ok) return undefined;
  const lit = result.literal;
  if (lit.type === 'string') return lit.value;
  return undefined;
}

function resolveTypographyParts(
  parts: TypographyParts,
  ctx: EvalContext,
): ResolvedTypographyValue | undefined {
  const fontFamily = resolvePartAsStringOrArray(parts.fontFamily, ctx);
  const fontSize = resolvePartAsNumber(parts.fontSize, 'fontSize', ctx);
  const fontWeight = resolvePartAsNumberOrString(parts.fontWeight, 'fontWeight', ctx);
  const lineHeight = resolvePartAsNumber(parts.lineHeight, 'lineHeight', ctx);
  const letterSpacing = resolvePartAsNumber(parts.letterSpacing, 'letterSpacing', ctx);

  if (
    fontFamily === undefined ||
    fontSize === undefined ||
    fontWeight === undefined ||
    lineHeight === undefined ||
    letterSpacing === undefined
  ) {
    return undefined;
  }

  const result: ResolvedTypographyValue = {
    fontFamily,
    fontSize,
    fontWeight,
    lineHeight,
    letterSpacing,
  };

  if (parts.paragraphSpacing !== undefined) {
    const v = resolvePartAsNumber(parts.paragraphSpacing, 'paragraphSpacing', ctx);
    if (v !== undefined) result.paragraphSpacing = v;
  }
  if (parts.textCase !== undefined) {
    const v = resolvePartAsString(parts.textCase, 'textCase', ctx);
    if (v !== undefined) result.textCase = v as ResolvedTypographyValue['textCase'];
  }
  if (parts.textDecoration !== undefined) {
    const v = resolvePartAsString(parts.textDecoration, 'textDecoration', ctx);
    if (v !== undefined) result.textDecoration = v as ResolvedTypographyValue['textDecoration'];
  }

  return result;
}

function resolveSingleBoxShadowPart(
  part: BoxShadowPart,
  ctx: EvalContext,
): ResolvedBoxShadowValue | undefined {
  const x = resolvePartAsNumber(part.x, 'dimension', ctx);
  const y = resolvePartAsNumber(part.y, 'dimension', ctx);
  const blur = resolvePartAsNumber(part.blur, 'dimension', ctx);
  const spread = resolvePartAsNumber(part.spread, 'dimension', ctx);
  const color = resolvePartAsColor(part.color, ctx);

  if (
    x === undefined ||
    y === undefined ||
    blur === undefined ||
    spread === undefined ||
    color === undefined
  ) {
    return undefined;
  }

  return {
    x,
    y,
    blur,
    spread,
    color,
    type: part.type,
  };
}

function resolveBoxShadowParts(
  parts: BoxShadowPart | BoxShadowPart[],
  ctx: EvalContext,
): ResolvedBoxShadowValue | ResolvedBoxShadowValue[] | undefined {
  if (Array.isArray(parts)) {
    const results: ResolvedBoxShadowValue[] = [];
    for (const part of parts) {
      const resolved = resolveSingleBoxShadowPart(part, ctx);
      if (resolved === undefined) return undefined;
      results.push(resolved);
    }
    return results;
  }
  return resolveSingleBoxShadowPart(parts, ctx);
}

function resolveBorderParts(
  parts: BorderParts,
  ctx: EvalContext,
): ResolvedBorderValue | undefined {
  const color = resolvePartAsColor(parts.color, ctx);
  const width = resolvePartAsNumber(parts.width, 'borderWidth', ctx);

  if (color === undefined || width === undefined) return undefined;

  const style = (parts.style ?? 'solid') as 'solid' | 'dashed' | 'dotted';

  return { color, width, style };
}

// Legacy API compat — old callers that pass composite parts via the old
// TypedValue-based interface. These are kept for backward compat and
// delegate to the new Token-based paths.

export function resolveComposite(
  type: CompositeVariableType,
  value: unknown,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedValue | undefined {
  // In the new system, composites are stored as tokens with `parts`.
  // Build a fake token to reuse the Token resolution path.
  const token = { type, parts: value } as unknown as AnyToken;
  return resolveCompositeToken(token, type, context, visited ?? new Set());
}
