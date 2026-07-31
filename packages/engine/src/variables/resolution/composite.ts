import type {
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
  resolveTokenSource,
  literalToResolvedValue,
  type VariableResolutionMemo,
} from './references';
import { makeEvalContext } from './context';
import { parseSource } from '../source/parseSource';
import { hasSource, hasParts, isMultiShadow } from '../predicates';
import { narrowDimension } from '../narrowing';
import { asVariableResolutionContext } from './context';
import {
  freezeResolutionResult,
  type ResolutionResult,
  type VariableResolutionContextInput,
} from './types';

/**
 * Resolve a composite token (typography/border/boxShadow) against a context.
 *
 * Two shapes:
 * 1. `{ source: "{path}" }` — the whole composite is a reference. Resolve the
 *    source first (must be a reference to another composite of the same type),
 *    then use that variable's parts.
 * 2. `{ parts: { ... } }` — flat string parts, each part resolved independently.
 *
 * @param visited BORROWED, not copied. Each referenced path is added before
 *   descending into it and removed again on every exit path (return, early
 *   return, throw), so the set is observably unchanged when this function
 *   returns — but it IS mutated in between. Do not pass a frozen set, and do
 *   not pass a set another observer reads concurrently.
 */
export function resolveCompositeVariableValue(
  compositeValue: AnyVariableValue,
  type: CompositeVariableType,
  context: VariableResolutionContextInput,
  visited: Set<string>,
  memo?: VariableResolutionMemo,
): ResolutionResult<ResolvedValue> {
  return freezeResolutionResult(
    resolveCompositeVariableValueInternal(compositeValue, type, context, visited, memo),
  );
}

function resolveCompositeVariableValueInternal(
  compositeValue: AnyVariableValue,
  type: CompositeVariableType,
  context: VariableResolutionContextInput,
  visited: Set<string>,
  memo?: VariableResolutionMemo,
): ResolutionResult<ResolvedValue> {
  if (hasSource(compositeValue)) {
    // Composite-as-reference: the source is "{path}" or similar.
    // Resolve by looking up the referenced variable.
    const ast = parseSource(compositeValue.source, 'string');
    if (ast.kind !== 'reference') {
      return { kind: 'Invalid', reason: 'Composite source must be a single reference' };
    }
    const refPath = ast.path as string;
    if (visited.has(refPath)) {
      return {
        kind: 'Cycle',
        path: refPath,
        cycle: Object.freeze([...visited, refPath]),
      };
    }
    // Mutable backtracking set — add before descending, delete on the way out.
    visited.add(refPath);
    try {
      const lookup = asVariableResolutionContext(context).lookup(refPath);
      if (lookup.kind !== 'Found') return lookup;
      if (lookup.variable.type !== type) {
        return {
          kind: 'Invalid',
          path: refPath,
          reason: `Expected ${type}, got ${lookup.variable.type}`,
        };
      }
      return resolveCompositeVariableValueInternal(
        lookup.variable.value,
        type,
        context,
        visited,
        memo,
      );
    } finally {
      visited.delete(refPath);
    }
  }

  if (!hasParts(compositeValue)) {
    return { kind: 'Invalid', reason: `Missing ${type} parts` };
  }
  const parts = (compositeValue as { parts: unknown }).parts;

  const ctx = makeEvalContext(context, visited, memo);

  switch (type) {
    case 'typography':
      return resolveTypographyParts(parts as TypographyParts, ctx);
    case 'boxShadow':
      return resolveBoxShadowParts(parts as BoxShadowPart | BoxShadowPart[], ctx);
    case 'border':
      return resolveBorderParts(parts as BorderParts, ctx);
  }
}

// --- Part resolvers ---

function resolvePartAsNumber(
  src: string | undefined,
  type: VariableType,
  ctx: EvalContext,
): ResolutionResult<number> {
  if (src === undefined) return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const lit = result.value;
  if (lit.type !== 'dimension') return { kind: 'Invalid', reason: `Expected ${type} number` };
  return { kind: 'Resolved', value: narrowDimension(lit) };
}

function resolvePartAsString(
  src: string | undefined,
  type: VariableType,
  ctx: EvalContext,
): ResolutionResult<string> {
  if (src === undefined) return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const resolved = literalToResolvedValue(result.value);
  return { kind: 'Resolved', value: typeof resolved === 'string' ? resolved : String(resolved) };
}

function resolvePartAsColor(src: string | undefined, ctx: EvalContext): ResolutionResult<RGBA> {
  if (src === undefined) return { kind: 'Invalid', reason: 'Missing color part' };
  const result = resolveTokenSource(src, 'color', ctx);
  if (result.kind !== 'Resolved') return result;
  if (result.value.type !== 'color') return { kind: 'Invalid', reason: 'Expected color part' };
  return { kind: 'Resolved', value: result.value.rgba };
}

function resolvePartAsNumberOrString(
  src: string | undefined,
  type: VariableType,
  ctx: EvalContext,
): ResolutionResult<number | string> {
  if (src === undefined) return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const lit = result.value;
  if (lit.type === 'dimension') return { kind: 'Resolved', value: narrowDimension(lit) };
  if (lit.type === 'fontWeight') return { kind: 'Resolved', value: lit.value };
  if (lit.type === 'string') return { kind: 'Resolved', value: lit.value };
  return { kind: 'Invalid', reason: `Expected ${type} number or string` };
}

function resolvePartAsStringOrArray(
  src: string | undefined,
  ctx: EvalContext,
): ResolutionResult<string | string[]> {
  if (src === undefined) return { kind: 'Invalid', reason: 'Missing fontFamily part' };
  const result = resolveTokenSource(src, 'fontFamily', ctx);
  if (result.kind !== 'Resolved') return result;
  const lit = result.value;
  if (lit.type === 'string') return { kind: 'Resolved', value: lit.value };
  return { kind: 'Invalid', reason: 'Expected font family string' };
}

function resolveTypographyParts(
  parts: TypographyParts,
  ctx: EvalContext,
): ResolutionResult<ResolvedTypographyValue> {
  const fontFamily = resolvePartAsStringOrArray(parts.fontFamily, ctx);
  const fontSize = resolvePartAsNumber(parts.fontSize, 'fontSize', ctx);
  const fontWeight = resolvePartAsNumberOrString(parts.fontWeight, 'fontWeight', ctx);
  const lineHeight = resolvePartAsNumber(parts.lineHeight, 'lineHeight', ctx);
  const letterSpacing = resolvePartAsNumber(parts.letterSpacing, 'letterSpacing', ctx);

  if (fontFamily.kind !== 'Resolved') return fontFamily;
  if (fontSize.kind !== 'Resolved') return fontSize;
  if (fontWeight.kind !== 'Resolved') return fontWeight;
  if (lineHeight.kind !== 'Resolved') return lineHeight;
  if (letterSpacing.kind !== 'Resolved') return letterSpacing;

  const result: ResolvedTypographyValue = {
    fontFamily: fontFamily.value,
    fontSize: fontSize.value,
    fontWeight: fontWeight.value,
    lineHeight: lineHeight.value,
    letterSpacing: letterSpacing.value,
  };

  if (parts.paragraphSpacing !== undefined) {
    const v = resolvePartAsNumber(parts.paragraphSpacing, 'paragraphSpacing', ctx);
    if (v.kind !== 'Resolved') return v;
    result.paragraphSpacing = v.value;
  }
  if (parts.textCase !== undefined) {
    const v = resolvePartAsString(parts.textCase, 'textCase', ctx);
    if (v.kind !== 'Resolved') return v;
    result.textCase = v.value as ResolvedTypographyValue['textCase'];
  }
  if (parts.textDecoration !== undefined) {
    const v = resolvePartAsString(parts.textDecoration, 'textDecoration', ctx);
    if (v.kind !== 'Resolved') return v;
    result.textDecoration = v.value as ResolvedTypographyValue['textDecoration'];
  }

  return { kind: 'Resolved', value: result };
}

function resolveSingleBoxShadowPart(
  part: BoxShadowPart,
  ctx: EvalContext,
): ResolutionResult<ResolvedBoxShadowValue> {
  const x = resolvePartAsNumber(part.x, 'dimension', ctx);
  const y = resolvePartAsNumber(part.y, 'dimension', ctx);
  const blur = resolvePartAsNumber(part.blur, 'dimension', ctx);
  const spread = resolvePartAsNumber(part.spread, 'dimension', ctx);
  const color = resolvePartAsColor(part.color, ctx);

  if (x.kind !== 'Resolved') return x;
  if (y.kind !== 'Resolved') return y;
  if (blur.kind !== 'Resolved') return blur;
  if (spread.kind !== 'Resolved') return spread;
  if (color.kind !== 'Resolved') return color;

  return {
    kind: 'Resolved',
    value: {
      x: x.value,
      y: y.value,
      blur: blur.value,
      spread: spread.value,
      color: color.value,
      type: part.type,
    },
  };
}

function resolveBoxShadowParts(
  parts: BoxShadowPart | BoxShadowPart[],
  ctx: EvalContext,
): ResolutionResult<ResolvedBoxShadowValue | ResolvedBoxShadowValue[]> {
  if (isMultiShadow(parts)) {
    const results: ResolvedBoxShadowValue[] = [];
    for (const part of parts) {
      const resolved = resolveSingleBoxShadowPart(part, ctx);
      if (resolved.kind !== 'Resolved') return resolved;
      results.push(resolved.value);
    }
    return { kind: 'Resolved', value: results };
  }
  return resolveSingleBoxShadowPart(parts, ctx);
}

function resolveBorderParts(
  parts: BorderParts,
  ctx: EvalContext,
): ResolutionResult<ResolvedBorderValue> {
  const color = resolvePartAsColor(parts.color, ctx);
  const width = resolvePartAsNumber(parts.width, 'borderWidth', ctx);

  if (color.kind !== 'Resolved') return color;
  if (width.kind !== 'Resolved') return width;

  const style = (parts.style ?? 'solid') as 'solid' | 'dashed' | 'dotted';

  return { kind: 'Resolved', value: { color: color.value, width: width.value, style } };
}
