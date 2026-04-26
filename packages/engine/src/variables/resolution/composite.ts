import type {
  Variable,
  CompositeVariableType,
  ResolvedValue,
  ResolvedTypographyValue,
  ResolvedBoxShadowValue,
  ResolvedBorderValue,
  TypographyValue,
  BoxShadowValue,
  BorderValue,
} from '../types';
import { narrowNumber, narrowRGBA, narrowStringOrArray, narrowNumberOrString } from '../narrowing';
import { resolveValue } from './references';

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
