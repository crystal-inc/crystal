import type { RGBA, GradientPaint } from '@repo/paint';
import {
  isCompositeType,
  type Variable,
  type TypedValue,
  type VariableType,
  type CompositeVariableType,
  type ResolvedValue,
  type ResolvedTypographyValue,
  type ResolvedBoxShadowValue,
  type ResolvedBorderValue,
  type ResolvedCompositionValue,
  type TypographyValue,
  type BoxShadowValue,
  type BorderValue,
  type CompositionValue,
  type GradientValue,
} from './types';
import { evaluateExpression } from './expression';
import { narrowNumber, narrowRGBA, narrowStringOrArray, narrowNumberOrString } from './narrowing';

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
  }
}

/**
 * Resolve a variable path from a flat context map.
 *
 * Handles cycle detection via a `visited` set. For composite variable
 * types with raw values, delegates to `resolveComposite` to resolve
 * nested TypedValue fields.
 */
export function resolveFromContext(
  path: string,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedValue | undefined {
  const v = visited ?? new Set<string>();
  if (v.has(path)) return undefined; // cycle detected
  v.add(path);

  const variable = context.get(path);
  if (!variable) return undefined;

  if (isCompositeType(variable.type) && variable.value.kind === 'raw') {
    return resolveComposite(variable.type, variable.value.value, context, v);
  }

  return resolveValue(variable.value, context, v);
}

/**
 * Resolve a composite authoring value into a concrete resolved value.
 *
 * Each composite type has its own shape — this function switches on `type`
 * and resolves the nested TypedValue fields within each composite.
 */
export function resolveComposite(
  type: CompositeVariableType,
  value: unknown,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedValue | undefined {
  switch (type) {
    case 'typography':
      return resolveTypography(value as TypographyValue, context, visited);
    case 'boxShadow':
      return resolveBoxShadow(value as BoxShadowValue | BoxShadowValue[], context, visited);
    case 'border':
      return resolveBorder(value as BorderValue, context, visited);
    case 'composition':
      return resolveComposition(value as CompositionValue, context, visited);
    case 'gradient':
      return resolveGradient(value as GradientValue, context, visited);
    default:
      return undefined;
  }
}

// --- Composite resolvers ---

function resolveTypography(
  typo: TypographyValue,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedTypographyValue | undefined {
  const fontFamily = resolveValue(typo.fontFamily, context, visited);
  const fontSize = resolveValue(typo.fontSize, context, visited);
  const fontWeight = resolveValue(typo.fontWeight, context, visited);
  const lineHeight = resolveValue(typo.lineHeight, context, visited);
  const letterSpacing = resolveValue(typo.letterSpacing, context, visited);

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
    fontFamily: narrowStringOrArray(fontFamily),
    fontSize: narrowNumber(fontSize),
    fontWeight: narrowNumberOrString(fontWeight),
    lineHeight: narrowNumber(lineHeight),
    letterSpacing: narrowNumber(letterSpacing),
  };

  if (typo.paragraphSpacing) {
    const v = resolveValue(typo.paragraphSpacing, context, visited);
    if (v !== undefined) result.paragraphSpacing = narrowNumber(v);
  }
  if (typo.textCase) {
    const v = resolveValue(typo.textCase, context, visited);
    // textCase raw values are validated string literals from TypedValue<'textCase'>
    if (v !== undefined) result.textCase = v as ResolvedTypographyValue['textCase'];
  }
  if (typo.textDecoration) {
    const v = resolveValue(typo.textDecoration, context, visited);
    // textDecoration raw values are validated string literals from TypedValue<'textDecoration'>
    if (v !== undefined) result.textDecoration = v as ResolvedTypographyValue['textDecoration'];
  }

  return result;
}

function resolveSingleBoxShadow(
  shadow: BoxShadowValue,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedBoxShadowValue | undefined {
  const x = resolveValue(shadow.x, context, visited);
  const y = resolveValue(shadow.y, context, visited);
  const blur = resolveValue(shadow.blur, context, visited);
  const spread = resolveValue(shadow.spread, context, visited);
  const color = resolveValue(shadow.color, context, visited);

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
    x: narrowNumber(x),
    y: narrowNumber(y),
    blur: narrowNumber(blur),
    spread: narrowNumber(spread),
    color: narrowRGBA(color),
    type: shadow.type,
  };
}

function resolveBoxShadow(
  value: BoxShadowValue | BoxShadowValue[],
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedBoxShadowValue | ResolvedBoxShadowValue[] | undefined {
  if (Array.isArray(value)) {
    const results: ResolvedBoxShadowValue[] = [];
    for (const shadow of value) {
      const resolved = resolveSingleBoxShadow(shadow, context, visited);
      if (resolved === undefined) return undefined;
      results.push(resolved);
    }
    return results;
  }
  return resolveSingleBoxShadow(value, context, visited);
}

function resolveBorder(
  border: BorderValue,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedBorderValue | undefined {
  const color = resolveValue(border.color, context, visited);
  const width = resolveValue(border.width, context, visited);

  if (color === undefined || width === undefined) return undefined;

  return {
    color: narrowRGBA(color),
    width: narrowNumber(width),
    style: border.style,
  };
}

function resolveComposition(
  comp: CompositionValue,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): ResolvedCompositionValue | undefined {
  const result: ResolvedCompositionValue = {};

  for (const [key, typedValue] of Object.entries(comp)) {
    const resolved = resolveValue(typedValue, context, visited);
    if (resolved === undefined) return undefined;
    result[key] = resolved;
  }

  return result;
}

const GRADIENT_TYPE_MAP: Record<GradientValue['type'], GradientPaint['type']> = {
  linear: 'linear-gradient',
  radial: 'radial-gradient',
  angular: 'angular-gradient',
  diamond: 'diamond-gradient',
};

function resolveGradient(
  grad: GradientValue,
  context: ReadonlyMap<string, Variable>,
  visited?: Set<string>,
): GradientPaint | undefined {
  const resolvedStops: Array<{ color: RGBA; position: number }> = [];

  for (const stop of grad.stops) {
    const color = resolveValue(stop.color, context, visited);
    if (color === undefined) return undefined;
    resolvedStops.push({ color: narrowRGBA(color), position: stop.position });
  }

  const paintType = GRADIENT_TYPE_MAP[grad.type];

  switch (grad.type) {
    case 'linear':
      return {
        type: paintType as 'linear-gradient',
        stops: resolvedStops,
        angle: grad.angle ?? 0,
      };
    case 'radial':
      return {
        type: paintType as 'radial-gradient',
        stops: resolvedStops,
        center: grad.center ?? { x: 0.5, y: 0.5 },
        radius: { x: grad.radiusX ?? 1, y: grad.radiusY ?? 1 },
      };
    case 'angular':
      return {
        type: paintType as 'angular-gradient',
        stops: resolvedStops,
        center: grad.center ?? { x: 0.5, y: 0.5 },
        angle: grad.angle ?? 0,
      };
    case 'diamond':
      return {
        type: paintType as 'diamond-gradient',
        stops: resolvedStops,
        center: grad.center ?? { x: 0.5, y: 0.5 },
        radius: { x: grad.radiusX ?? 1, y: grad.radiusY ?? 1 },
      };
    default:
      return undefined;
  }
}
