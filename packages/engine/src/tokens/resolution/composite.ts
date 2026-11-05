import type {
  TokenType,
  CompositeTokenType,
  ResolvedValue,
  ResolvedTypographyValue,
  ResolvedEffectValue,
  ResolvedStrokeValue,
  TokenValue,
  TypographyParts,
  StrokeParts,
  EffectPart,
} from '../types';
import { applyColorModifier } from './modifier';
import { isRGBA, type RGBA } from '@repo/paint';
import type { EvalContext } from '../source/evalSource';
import {
  resolveTokenSource,
  resolveTokenValue,
  literalToResolvedValue,
  type TokenResolutionMemo,
} from './references';
import { asTokenResolutionContext, makeEvalContext } from './context';
import { parseSource } from '../source/parseSource';
import { hasSource, hasParts } from '../predicates';
import { narrowDimension } from '../narrowing';
import {
  freezeResolutionResult,
  type ResolutionResult,
  type TokenResolutionContextInput,
} from './types';

/**
 * Resolve a composite token (typography/border/shadow) against a context.
 *
 * Two shapes:
 * 1. `{ source: "{path}" }` — the whole composite is a reference. Resolve the
 *    source first (must be a reference to another composite of the same type),
 *    then use that token's parts.
 * 2. `{ parts: { ... } }` — flat string parts, each part resolved independently.
 *
 * @param visited BORROWED, not copied. Each referenced path is added before
 *   descending into it and removed again on every exit path (return, early
 *   return, throw), so the set is observably unchanged when this function
 *   returns — but it IS mutated in between. Do not pass a frozen set, and do
 *   not pass a set another observer reads concurrently.
 */
export function resolveCompositeTokenValue(
  compositeValue: TokenValue,
  type: CompositeTokenType,
  context: TokenResolutionContextInput,
  visited: Set<string>,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedValue> {
  return freezeResolutionResult(
    resolveCompositeTokenValueInternal(
      compositeValue,
      type,
      context,
      visited,
      memo,
    ),
  );
}

function resolveCompositeTokenValueInternal(
  compositeValue: TokenValue,
  type: CompositeTokenType,
  context: TokenResolutionContextInput,
  visited: Set<string>,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedValue> {
  // A composite-as-reference hop is a TAIL call, so it is walked with a loop
  // rather than recursion — the same shape, and for the same reason, as the
  // reference case in `evalSource`. A long enough chain of DISTINCT paths
  // overflows the JS stack, and an overflow is a THROW: it escapes the tagged
  // result this resolver promises to be total over, past every caller that was
  // told it only ever returns `Resolved | Missing | Conflict | Cycle |
  // Invalid`. Chain depth arrives from imported JSON and no codec caps it, so
  // it is not a depth anyone chose.
  //
  // `visited` is BORROWED, so every path added on the way down is removed on
  // the way out — recorded in order and unwound in the `finally`, which is
  // what makes the set observably unchanged whichever branch returns.
  const descended: string[] = [];
  try {
    let current = compositeValue;
    for (;;) {
      if (hasSource(current)) {
        // Composite-as-reference: the source is "{path}" or similar.
        // Resolve by looking up the referenced token.
        const ast = parseSource(current.source, 'keyword');
        if (ast.kind !== 'reference') {
          return {
            kind: 'Invalid',
            reason: 'Composite source must be a single reference',
          };
        }
        const refPath = ast.path as string;
        if (visited.has(refPath)) {
          return {
            kind: 'Cycle',
            path: refPath,
            cycle: Object.freeze([...visited, refPath]),
          };
        }
        visited.add(refPath);
        descended.push(refPath);
        const lookup = asTokenResolutionContext(context).lookup(refPath);
        if (lookup.kind !== 'Found') return lookup;
        if (lookup.token.type !== type) {
          return {
            kind: 'Invalid',
            path: refPath,
            reason: `Expected ${type}, got ${lookup.token.type}`,
          };
        }
        current = lookup.token.value;
        continue;
      }

      if (!hasParts(current)) {
        return { kind: 'Invalid', reason: `Missing ${type} parts` };
      }
      const parts = (current as { parts: unknown }).parts;

      const ctx = makeEvalContext(context, visited, memo);

      switch (type) {
        case 'typography':
          return resolveTypographyParts(parts as TypographyParts, ctx);
        case 'effect':
          return resolveEffectParts(parts as EffectPart, ctx, context, memo);
        case 'stroke':
          return resolveStrokeParts(parts as StrokeParts, ctx, context, memo);
      }
    }
  } finally {
    for (let i = descended.length - 1; i >= 0; i -= 1)
      visited.delete(descended[i]!);
  }
}

// --- Part resolvers ---

function resolvePartAsNumber(
  src: string | undefined,
  type: TokenType,
  ctx: EvalContext,
): ResolutionResult<number> {
  if (src === undefined)
    return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const lit = result.value;
  if (lit.type !== 'dimension')
    return { kind: 'Invalid', reason: `Expected ${type} number` };
  return { kind: 'Resolved', value: narrowDimension(lit, ctx.baseFontSize) };
}

function resolvePartAsString(
  src: string | undefined,
  type: TokenType,
  ctx: EvalContext,
): ResolutionResult<string> {
  if (src === undefined)
    return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const resolved = literalToResolvedValue(result.value, ctx.baseFontSize);
  return {
    kind: 'Resolved',
    value: typeof resolved === 'string' ? resolved : String(resolved),
  };
}

function resolvePartAsColor(
  src: string | undefined,
  context: TokenResolutionContextInput,
  visited: Set<string>,
  memo?: TokenResolutionMemo,
): ResolutionResult<RGBA> {
  if (src === undefined)
    return { kind: 'Invalid', reason: 'Missing color part' };
  const result = resolveTokenValue(
    { type: 'color', source: src },
    'color',
    context,
    visited,
    memo,
  );
  if (result.kind !== 'Resolved') return result;
  if (!isRGBA(result.value))
    return { kind: 'Invalid', reason: 'Expected color part' };
  return { kind: 'Resolved', value: result.value };
}

function resolvePartAsNumberOrString(
  src: string | undefined,
  type: TokenType,
  ctx: EvalContext,
): ResolutionResult<number | string> {
  if (src === undefined)
    return { kind: 'Invalid', reason: `Missing ${type} part` };
  const result = resolveTokenSource(src, type, ctx);
  if (result.kind !== 'Resolved') return result;
  const lit = result.value;
  if (lit.type === 'dimension')
    return { kind: 'Resolved', value: narrowDimension(lit, ctx.baseFontSize) };
  if (lit.type === 'fontWeight') return { kind: 'Resolved', value: lit.value };
  if (lit.type === 'string') return { kind: 'Resolved', value: lit.value };
  return { kind: 'Invalid', reason: `Expected ${type} number or string` };
}

function resolvePartAsStringOrArray(
  src: string | undefined,
  ctx: EvalContext,
): ResolutionResult<string | string[]> {
  if (src === undefined)
    return { kind: 'Invalid', reason: 'Missing fontFamily part' };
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
    const v = resolvePartAsNumber(parts.paragraphSpacing, 'dimension', ctx);
    if (v.kind !== 'Resolved') return v;
    result.paragraphSpacing = v.value;
  }
  if (parts.paragraphIndent !== undefined) {
    const v = resolvePartAsNumber(parts.paragraphIndent, 'dimension', ctx);
    if (v.kind !== 'Resolved') return v;
    result.paragraphIndent = v.value;
  }
  if (parts.textCase !== undefined) {
    const v = resolvePartAsString(parts.textCase, 'textCase', ctx);
    if (v.kind !== 'Resolved') return v;
    result.textCase = v.value as ResolvedTypographyValue['textCase'];
  }
  if (parts.textDecoration !== undefined) {
    const v = resolvePartAsString(parts.textDecoration, 'textDecoration', ctx);
    if (v.kind !== 'Resolved') return v;
    result.textDecoration =
      v.value as ResolvedTypographyValue['textDecoration'];
  }

  return { kind: 'Resolved', value: result };
}

function resolveEffectParts(
  part: EffectPart,
  ctx: EvalContext,
  context: TokenResolutionContextInput,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedEffectValue> {
  const radius = resolvePartAsNumber(part.radius, 'dimension', ctx);
  if (radius.kind !== 'Resolved') return radius;
  if (part.type === 'blur' || part.type === 'backgroundBlur') {
    return {
      kind: 'Resolved',
      value: { type: part.type, radius: radius.value },
    };
  }
  if (part.type !== 'dropShadow' && part.type !== 'innerShadow') {
    return { kind: 'Invalid', reason: 'Invalid effect type' };
  }
  const x = resolvePartAsNumber(part.x, 'dimension', ctx);
  const y = resolvePartAsNumber(part.y, 'dimension', ctx);
  const spread = resolvePartAsNumber(part.spread, 'dimension', ctx);
  const color = resolvePartAsColor(part.color, context, ctx.visited, memo);
  if (x.kind !== 'Resolved') return x;
  if (y.kind !== 'Resolved') return y;
  if (spread.kind !== 'Resolved') return spread;
  if (color.kind !== 'Resolved') return color;
  const shadowColor =
    part.opacity === undefined
      ? color.value
      : applyColorModifier(
          color.value,
          { type: 'alpha', value: part.opacity, space: 'srgb' },
          ctx,
        );
  if (!shadowColor)
    return { kind: 'Invalid', reason: 'Cannot resolve shadow opacity' };
  return {
    kind: 'Resolved',
    value: {
      type: part.type,
      radius: radius.value,
      color: shadowColor,
      x: x.value,
      y: y.value,
      spread: spread.value,
    },
  };
}

function resolveStrokeParts(
  parts: StrokeParts,
  ctx: EvalContext,
  context: TokenResolutionContextInput,
  memo?: TokenResolutionMemo,
): ResolutionResult<ResolvedStrokeValue> {
  const color = resolvePartAsColor(parts.color, context, ctx.visited, memo);
  const width = resolvePartAsNumber(parts.width, 'strokeWidth', ctx);

  if (color.kind !== 'Resolved') return color;
  if (width.kind !== 'Resolved') return width;

  const style = (parts.style ?? 'solid') as 'solid' | 'dashed' | 'dotted';

  return {
    kind: 'Resolved',
    value: { color: color.value, width: width.value, style },
  };
}
