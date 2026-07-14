import type {
  Variable,
  VariableType,
  CompositeVariableType,
  ResolvedValue,
  ResolvedTypographyValue,
  ResolvedBoxShadowValue,
  ResolvedBorderValue,
  AnyVariableValue,
  TypographyParts,
  BorderParts,
  BoxShadowPart,
} from '../types';
import type { RGBA } from '@repo/paint';
import type { EvalContext } from '../source/evalSource';
import {
  resolveFromContext,
  resolveTokenSource,
  literalToResolvedValue,
  resolvedValueToParsedLiteral,
} from './references';
import { makeEvalContext } from './context';
import { parseSource } from '../source/parseSource';
import type { ParsedLiteral } from '../source/literalParsers';
import { hasSource, hasParts, isMultiShadow } from '../predicates';
import { narrowDimension } from '../narrowing';

/**
 * Resolve a composite token (typography/border/boxShadow) against a context.
 *
 * Two shapes:
 * 1. `{ source: "{path}" }` — the whole composite is a reference. Resolve the
 *    source first (must be a reference to another composite of the same type),
 *    then use that variable's parts.
 * 2. `{ parts: { ... } }` — flat string parts, each part resolved independently.
 */
export function resolveCompositeVariableValue(
  compositeValue: AnyVariableValue,
  type: CompositeVariableType,
  context: ReadonlyMap<string, Variable>,
  visited: Set<string>,
  memo?: Map<string, ResolvedValue>,
): ResolvedValue | undefined {
  if (hasSource(compositeValue)) {
    // Composite-as-reference: the source is "{path}" or similar.
    // Resolve by looking up the referenced variable.
    const ast = parseSource(compositeValue.source, 'string');
    if (ast.kind !== 'reference') return undefined;
    const refPath = ast.path as string;
    if (visited.has(refPath)) return undefined;
    const refVar = context.get(refPath);
    if (!refVar || refVar.type !== type) return undefined;
    return resolveFromContext(refPath, context, visited, memo);
  }

  if (!hasParts(compositeValue)) return undefined;
  const parts = (compositeValue as { parts: unknown }).parts;

  const resolve = memo
    ? (path: string): ParsedLiteral | null => {
        const resolved = resolveFromContext(path, context, visited, memo);
        return resolved === undefined
          ? null
          : resolvedValueToParsedLiteral(resolved);
      }
    : undefined;
  const ctx = makeEvalContext(context, visited, resolve);

  switch (type) {
    case 'typography':
      return resolveTypographyParts(parts as TypographyParts, ctx);
    case 'boxShadow':
      return resolveBoxShadowParts(
        parts as BoxShadowPart | BoxShadowPart[],
        ctx,
      );
    case 'border':
      return resolveBorderParts(parts as BorderParts, ctx);
    default:
      return undefined;
  }
}

// --- Part resolvers ---

function resolvePartAsNumber(
  src: string | undefined,
  type: VariableType,
  ctx: EvalContext,
): number | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, type, ctx);
  if (!result.ok) return undefined;
  const lit = result.literal;
  if (lit.type !== 'dimension') return undefined;
  return narrowDimension(lit);
}

function resolvePartAsString(
  src: string | undefined,
  type: VariableType,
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
): RGBA | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, 'color', ctx);
  if (!result.ok) return undefined;
  if (result.literal.type !== 'color') return undefined;
  return result.literal.rgba;
}

function resolvePartAsNumberOrString(
  src: string | undefined,
  type: VariableType,
  ctx: EvalContext,
): number | string | undefined {
  if (src === undefined) return undefined;
  const result = resolveTokenSource(src, type, ctx);
  if (!result.ok) return undefined;
  const lit = result.literal;
  if (lit.type === 'dimension') return narrowDimension(lit);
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
  const fontWeight = resolvePartAsNumberOrString(
    parts.fontWeight,
    'fontWeight',
    ctx,
  );
  const lineHeight = resolvePartAsNumber(parts.lineHeight, 'lineHeight', ctx);
  const letterSpacing = resolvePartAsNumber(
    parts.letterSpacing,
    'letterSpacing',
    ctx,
  );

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
    const v = resolvePartAsNumber(
      parts.paragraphSpacing,
      'paragraphSpacing',
      ctx,
    );
    if (v !== undefined) result.paragraphSpacing = v;
  }
  if (parts.textCase !== undefined) {
    const v = resolvePartAsString(parts.textCase, 'textCase', ctx);
    if (v !== undefined)
      result.textCase = v as ResolvedTypographyValue['textCase'];
  }
  if (parts.textDecoration !== undefined) {
    const v = resolvePartAsString(parts.textDecoration, 'textDecoration', ctx);
    if (v !== undefined)
      result.textDecoration = v as ResolvedTypographyValue['textDecoration'];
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
  if (isMultiShadow(parts)) {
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
