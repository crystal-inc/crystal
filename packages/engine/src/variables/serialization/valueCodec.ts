import { rgbaToHex, rgbaToHex8, hexToRgba } from '@repo/paint';
import {
  type VariableType,
  type CompositeVariableType,
  type AnyVariableValue,
  type TypographyParts,
  type BoxShadowPart,
  type BorderParts,
  type ColorSpace,
  type ColorModifier,
} from '../types';
import { isCompositeType } from '../helpers';
import { asPureReference } from '../source/references';

// --- DTCG/TS ↔ internal type mapping ---
//
// Some DTCG dialects use plural type names (`fontSizes`, `lineHeights`, etc.)
// plus a few legacy aliases (`text`). Our internal `VariableType` uses
// singular. These two helpers translate both ways so the rest of the
// serializer operates on the canonical internal names.
//
// W3C DTCG calls the shadow type `shadow` while some DTCG dialects use
// `boxShadow`; we emit `boxShadow` for ecosystem compatibility. Reading a
// foreign `$type` back is the canonical standard codec's job, not this
// module's — there is no reverse map here.

/** Our internal VariableType → DTCG/TS $type. */
const INTERNAL_TO_DTCG: Partial<Record<VariableType, string>> = {
  fontSize: 'fontSizes',
  lineHeight: 'lineHeights',
  fontFamily: 'fontFamilies',
  fontWeight: 'fontWeights',
};

export function internalToDtcgType(internalType: VariableType): string {
  return INTERNAL_TO_DTCG[internalType] ?? internalType;
}

// --- Runtime type helpers ---

/** Narrow unknown to Record<string, unknown> with runtime check. */
export function asRecord(v: unknown): Record<string, unknown> {
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
  return {};
}

// --- Value serialization ---

/**
 * Serialize an AnyVariableValue's source (or parts for composites) into a DTCG-compatible $value.
 *
 * - Primitive with source `{path}`: emit as `{path}` reference string.
 * - Primitive with raw literal source: emit the raw value (number, boolean, etc.)
 * - Color: emit as hex string.
 * - Composite with parts: emit as object (recursively).
 * - Composite with source: emit as reference string.
 */
export function serializeVariableValue(value: AnyVariableValue, type: VariableType): unknown {
  const t = value as Record<string, unknown>;

  if (isCompositeType(type)) {
    if (typeof t.source === 'string') return t.source; // reference
    if (t.parts) return serializeCompositeParts(t.parts, type);
    return undefined;
  }

  // Primitive
  const source = t.source as string;
  if (!source) return source;

  // Reference: pass through as-is
  if (asPureReference(source) !== null) return source;

  // Color: parse & re-serialize to hex for canonical output
  if (type === 'color') {
    const rgba = hexToRgba(source);
    if (rgba) return rgba.a < 1 ? rgbaToHex8(rgba) : rgbaToHex(rgba);
    return source; // reference or expression — pass through
  }

  // Numeric-ish types: try to parse as number for canonical output
  if (isNumericType(type)) {
    const n = Number(source);
    if (Number.isFinite(n)) return n;
    return source; // expression or reference — pass through
  }

  // Boolean
  if (type === 'boolean') {
    if (source === 'true') return true;
    if (source === 'false') return false;
    return source;
  }

  return source;
}

function isNumericType(type: VariableType): boolean {
  return (
    type === 'number' ||
    type === 'opacity' ||
    type === 'fontSize' ||
    type === 'lineHeight' ||
    type === 'letterSpacing' ||
    type === 'paragraphSpacing' ||
    type === 'paragraphIndent' ||
    type === 'dimension' ||
    type === 'sizing' ||
    type === 'spacing' ||
    type === 'borderRadius' ||
    type === 'borderWidth'
  );
}

/**
 * Serialize composite parts to a plain JSON-compatible object.
 */
function serializeCompositeParts(parts: unknown, type: CompositeVariableType): unknown {
  if (!parts || typeof parts !== 'object') return parts;

  if (type === 'boxShadow') {
    if (Array.isArray(parts)) {
      return (parts as BoxShadowPart[]).map(serializeSingleBoxShadowPart);
    }
    return serializeSingleBoxShadowPart(parts as BoxShadowPart);
  }

  if (type === 'typography') {
    return serializeTypographyParts(parts as TypographyParts);
  }

  if (type === 'border') {
    return serializeBorderParts(parts as BorderParts);
  }

  return parts;
}

function serializeSingleBoxShadowPart(part: BoxShadowPart): Record<string, unknown> {
  const out: Record<string, unknown> = { type: part.type };
  out.color = serializeColorSource(part.color);
  out.x = serializeDimensionSource(part.x);
  out.y = serializeDimensionSource(part.y);
  out.blur = serializeDimensionSource(part.blur);
  out.spread = serializeDimensionSource(part.spread);
  if (part.blendMode !== undefined) out.blendMode = part.blendMode;
  return out;
}

function serializeTypographyParts(parts: TypographyParts): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (parts.fontFamily !== undefined) out.fontFamily = parts.fontFamily;
  if (parts.fontSize !== undefined) out.fontSize = serializeDimensionSource(parts.fontSize);
  if (parts.fontWeight !== undefined) out.fontWeight = serializeFontWeightSource(parts.fontWeight);
  if (parts.lineHeight !== undefined) out.lineHeight = serializeDimensionSource(parts.lineHeight);
  if (parts.letterSpacing !== undefined)
    out.letterSpacing = serializeDimensionSource(parts.letterSpacing);
  if (parts.paragraphSpacing !== undefined)
    out.paragraphSpacing = serializeDimensionSource(parts.paragraphSpacing);
  if (parts.paragraphIndent !== undefined)
    out.paragraphIndent = serializeDimensionSource(parts.paragraphIndent);
  if (parts.textCase !== undefined) out.textCase = parts.textCase;
  if (parts.textDecoration !== undefined) out.textDecoration = parts.textDecoration;
  return out;
}

function serializeBorderParts(parts: BorderParts): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (parts.color !== undefined) out.color = serializeColorSource(parts.color);
  if (parts.width !== undefined) out.width = serializeDimensionSource(parts.width);
  if (parts.style !== undefined) out.style = parts.style;
  return out;
}

function serializeColorSource(src: string): unknown {
  if (asPureReference(src) !== null) return src;
  const rgba = hexToRgba(src);
  if (rgba) return rgba.a < 1 ? rgbaToHex8(rgba) : rgbaToHex(rgba);
  return src;
}

function serializeDimensionSource(src: string): unknown {
  if (asPureReference(src) !== null) return src;
  const n = Number(src);
  if (Number.isFinite(n)) return n;
  return src;
}

function serializeFontWeightSource(src: string): unknown {
  if (asPureReference(src) !== null) return src;
  const n = Number(src);
  if (Number.isFinite(n)) return n;
  return src; // keyword like "bold"
}

// --- Value parsing (JSON → AnyVariableValue) ---

/**
 * Parse a DTCG $value + type into an AnyVariableValue.
 */
export function parseVariableValue(value: unknown, type: VariableType): AnyVariableValue {
  if (isCompositeType(type)) {
    return parseCompositeVariableValue(value, type);
  }
  return parsePrimitiveVariableValue(value, type);
}

function parsePrimitiveVariableValue(value: unknown, type: VariableType): AnyVariableValue {
  const source = valueToSource(value, type);
  return { type, source } as AnyVariableValue;
}

function valueToSource(value: unknown, _type: VariableType): string {
  if (typeof value === 'string') return value; // reference, expression, or string literal
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return String(value);
  // null/undefined/object → empty string (fallback)
  return '';
}

function parseCompositeVariableValue(
  value: unknown,
  type: CompositeVariableType,
): AnyVariableValue {
  // A string value means it's a reference to another composite variable value
  if (typeof value === 'string') {
    return { type, source: value } as AnyVariableValue;
  }

  if (type === 'typography') {
    const obj = asRecord(value);
    const parts = parseTypographyParts(obj);
    return { type: 'typography', parts } as AnyVariableValue;
  }

  if (type === 'boxShadow') {
    const parts = parseBoxShadowParts(value);
    return { type: 'boxShadow', parts } as AnyVariableValue;
  }

  if (type === 'border') {
    const obj = asRecord(value);
    const parts = parseBorderParts(obj);
    return { type: 'border', parts } as AnyVariableValue;
  }

  return { type, source: '' } as AnyVariableValue;
}

function parseTypographyParts(obj: Record<string, unknown>): TypographyParts {
  const parts: { -readonly [Key in keyof TypographyParts]: TypographyParts[Key] } = {};
  if (obj.fontFamily !== undefined) parts.fontFamily = valueToSource(obj.fontFamily, 'fontFamily');
  if (obj.fontSize !== undefined) parts.fontSize = valueToSource(obj.fontSize, 'fontSize');
  if (obj.fontWeight !== undefined) parts.fontWeight = valueToSource(obj.fontWeight, 'fontWeight');
  if (obj.lineHeight !== undefined) parts.lineHeight = valueToSource(obj.lineHeight, 'lineHeight');
  if (obj.letterSpacing !== undefined)
    parts.letterSpacing = valueToSource(obj.letterSpacing, 'letterSpacing');
  if (obj.paragraphSpacing !== undefined)
    parts.paragraphSpacing = valueToSource(obj.paragraphSpacing, 'paragraphSpacing');
  if (obj.paragraphIndent !== undefined)
    parts.paragraphIndent = valueToSource(obj.paragraphIndent, 'paragraphIndent');
  if (obj.textCase !== undefined) parts.textCase = valueToSource(obj.textCase, 'textCase');
  if (obj.textDecoration !== undefined)
    parts.textDecoration = valueToSource(obj.textDecoration, 'textDecoration');
  return parts;
}

function parseSingleBoxShadowPart(obj: Record<string, unknown>): BoxShadowPart {
  const shadowType =
    typeof obj.type === 'string' && (obj.type === 'dropShadow' || obj.type === 'innerShadow')
      ? (obj.type as 'dropShadow' | 'innerShadow')
      : 'dropShadow';
  return {
    type: shadowType,
    color: valueToSource(obj.color, 'color'),
    x: valueToSource(obj.x, 'dimension'),
    y: valueToSource(obj.y, 'dimension'),
    blur: valueToSource(obj.blur, 'dimension'),
    spread: valueToSource(obj.spread, 'dimension'),
    ...(obj.blendMode !== undefined ? { blendMode: valueToSource(obj.blendMode, 'string') } : {}),
  };
}

function parseBoxShadowParts(value: unknown): BoxShadowPart | BoxShadowPart[] {
  if (Array.isArray(value)) {
    return value.map((item) => parseSingleBoxShadowPart(asRecord(item)));
  }
  return parseSingleBoxShadowPart(asRecord(value));
}

function parseBorderParts(obj: Record<string, unknown>): BorderParts {
  const parts: { -readonly [Key in keyof BorderParts]: BorderParts[Key] } = {};
  if (obj.color !== undefined) parts.color = valueToSource(obj.color, 'color');
  if (obj.width !== undefined) parts.width = valueToSource(obj.width, 'borderWidth');
  if (obj.style !== undefined) parts.style = valueToSource(obj.style, 'string');
  return parts;
}

// --- Color modify extension ---
//
// DTCG `$value` for a color token holds only the base color — there is no
// standard slot for post-processing operations like lighten / darken / alpha /
// mix. We carry those under `$extensions[KEY].modify`: the `$value` holds the
// base (raw / reference / expression), the extension carries the operation,
// and tooling that doesn't know about modifiers still sees a plausible base.
//
// On import: when a `color` variable carries the extension, hydrate it as
// a `modifier` on the variable value.
// On export: when the variable has a modifier, write it back under the
// extension key.

/**
 * Wire-format key for the color modify extension under DTCG `$extensions`.
 *
 * TODO: rename to the app's final marketing name once it lands. Switching
 * the key is a one-line change here; older JSON files written under the
 * previous key will not auto-migrate.
 */
export const COLOR_MODIFY_EXTENSION_KEY = 'designer';

/** Wire-format shape of the color modify extension (DTCG ecosystem). */
interface ColorModifyExtension {
  type: 'lighten' | 'darken' | 'alpha' | 'mix';
  value: unknown; // amount — number, "0.2", "{ref}", or "{ref} + 1"
  space?: ColorSpace;
  color?: unknown; // mixWith (only for type: "mix")
}

export function colorModifierToModify(mod: ColorModifier): ColorModifyExtension {
  // Emit the value as a number when it's a pure numeric string (e.g. "0.2" → 0.2)
  // so that round-trips through DTCG JSON preserve the original numeric type.
  // Reference strings (e.g. "{motion.hoverShift}") are kept as strings.
  const valueOut: unknown =
    asPureReference(mod.value) !== null
      ? mod.value
      : Number.isFinite(Number(mod.value))
        ? Number(mod.value)
        : mod.value;
  const base: ColorModifyExtension = {
    type: mod.type,
    value: valueOut,
    space: mod.space,
  };
  if (mod.type === 'mix') {
    base.color = mod.color;
  }
  return base;
}
