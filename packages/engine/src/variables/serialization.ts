import { rgbaToHex, rgbaToHex8, hexToRgba } from '@repo/paint';
import type { VariableStore } from './VariableStore';
import { specializeDTCGDimension } from './dtcg-import';
import {
  isCompositeType,
  type VariableType,
  type CompositeVariableType,
  type Variable,
  type VariableSet,
  type SerializedVariableStore,
  type AnyToken,
  type TypographyParts,
  type BoxShadowPart,
  type BorderParts,
  type ImportReport,
  type ImportSkippedEntry,
  type ImportMigratedEntry,
  type ColorSpace,
} from './types';

// --- DTCG/TS ↔ internal type mapping ---
//
// Tokens Studio and some DTCG dialects use plural type names (`fontSizes`,
// `lineHeights`, etc.) plus a few legacy aliases (`text`). Our internal
// `VariableType` uses singular. These two helpers translate both ways so the
// rest of the serializer operates on the canonical internal names.
//
// W3C DTCG calls the shadow type `shadow` while Tokens Studio uses
// `boxShadow` — we accept either on import and emit `boxShadow` to keep
// round-trips with Tokens Studio clean.

/** DTCG/TS $type → our internal VariableType. */
const DTCG_TO_INTERNAL: Record<string, VariableType> = {
  fontSizes: 'fontSize',
  lineHeights: 'lineHeight',
  fontFamilies: 'fontFamily',
  fontWeights: 'fontWeight',
  text: 'string',
  shadow: 'boxShadow',
};

/** Our internal VariableType → DTCG/TS $type. */
const INTERNAL_TO_DTCG: Partial<Record<VariableType, string>> = {
  fontSize: 'fontSizes',
  lineHeight: 'lineHeights',
  fontFamily: 'fontFamilies',
  fontWeight: 'fontWeights',
};

/**
 * Token types we don't carry. Surfaced through `ImportReport.skipped` so the
 * UI can show the user exactly what was dropped from a Tokens Studio / DTCG
 * import.
 */
const SKIPPED_DTCG_TYPES = new Set(['duration', 'cubicBezier', 'transition', 'gradient']);

export function dtcgToInternalType(dtcgType: string): VariableType {
  return DTCG_TO_INTERNAL[dtcgType] ?? (dtcgType as VariableType);
}

export function internalToDtcgType(internalType: VariableType): string {
  return INTERNAL_TO_DTCG[internalType] ?? internalType;
}

// --- Runtime type helpers ---

/** Narrow unknown to Record<string, unknown> with runtime check. */
function asRecord(v: unknown): Record<string, unknown> {
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
  return {};
}

// --- Token serialization / parsing ---

/**
 * Serialize an AnyToken's source (or parts for composites) into a DTCG-compatible $value.
 *
 * - Primitive with source `{path}`: emit as `{path}` reference string.
 * - Primitive with raw literal source: emit the raw value (number, boolean, etc.)
 * - Color: emit as hex string.
 * - Composite with parts: emit as object (recursively).
 * - Composite with source: emit as reference string.
 */
export function serializeToken(token: AnyToken, type: VariableType): unknown {
  const t = token as Record<string, unknown>;

  if (isCompositeType(type)) {
    if (typeof t.source === 'string') return t.source; // reference
    if (t.parts) return serializeCompositeParts(t.parts, type);
    return undefined;
  }

  // Primitive
  const source = t.source as string;
  if (!source) return source;

  // Reference: pass through as-is
  if (/^\{[^}]+\}$/.test(source.trim())) return source;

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
    type === 'number' || type === 'opacity' ||
    type === 'fontSize' || type === 'lineHeight' ||
    type === 'letterSpacing' || type === 'paragraphSpacing' ||
    type === 'paragraphIndent' || type === 'dimension' ||
    type === 'sizing' || type === 'spacing' ||
    type === 'borderRadius' || type === 'borderWidth'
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
  if (parts.letterSpacing !== undefined) out.letterSpacing = serializeDimensionSource(parts.letterSpacing);
  if (parts.paragraphSpacing !== undefined) out.paragraphSpacing = serializeDimensionSource(parts.paragraphSpacing);
  if (parts.paragraphIndent !== undefined) out.paragraphIndent = serializeDimensionSource(parts.paragraphIndent);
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
  if (/^\{[^}]+\}$/.test(src.trim())) return src;
  const rgba = hexToRgba(src);
  if (rgba) return rgba.a < 1 ? rgbaToHex8(rgba) : rgbaToHex(rgba);
  return src;
}

function serializeDimensionSource(src: string): unknown {
  if (/^\{[^}]+\}$/.test(src.trim())) return src;
  const n = Number(src);
  if (Number.isFinite(n)) return n;
  return src;
}

function serializeFontWeightSource(src: string): unknown {
  if (/^\{[^}]+\}$/.test(src.trim())) return src;
  const n = Number(src);
  if (Number.isFinite(n)) return n;
  return src; // keyword like "bold"
}

// --- Token parsing (JSON → AnyToken) ---

/**
 * Parse a DTCG $value + type into an AnyToken.
 */
export function parseTokenValue(value: unknown, type: VariableType): AnyToken {
  if (isCompositeType(type)) {
    return parseCompositeToken(value, type);
  }
  return parsePrimitiveToken(value, type);
}

function parsePrimitiveToken(value: unknown, type: VariableType): AnyToken {
  const source = valueToSource(value, type);
  return { type, source } as AnyToken;
}

function valueToSource(value: unknown, _type: VariableType): string {
  if (typeof value === 'string') return value; // reference, expression, or string literal
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return String(value);
  // null/undefined/object → empty string (fallback)
  return '';
}

function parseCompositeToken(value: unknown, type: CompositeVariableType): AnyToken {
  // A string value means it's a reference to another composite token
  if (typeof value === 'string') {
    return { type, source: value } as AnyToken;
  }

  if (type === 'typography') {
    const obj = asRecord(value);
    const parts = parseTypographyParts(obj);
    return { type: 'typography', parts } as AnyToken;
  }

  if (type === 'boxShadow') {
    const parts = parseBoxShadowParts(value);
    return { type: 'boxShadow', parts } as AnyToken;
  }

  if (type === 'border') {
    const obj = asRecord(value);
    const parts = parseBorderParts(obj);
    return { type: 'border', parts } as AnyToken;
  }

  return { type, source: '' } as AnyToken;
}

function parseTypographyParts(obj: Record<string, unknown>): TypographyParts {
  const parts: TypographyParts = {};
  if (obj.fontFamily !== undefined) parts.fontFamily = valueToSource(obj.fontFamily, 'fontFamily');
  if (obj.fontSize !== undefined) parts.fontSize = valueToSource(obj.fontSize, 'fontSize');
  if (obj.fontWeight !== undefined) parts.fontWeight = valueToSource(obj.fontWeight, 'fontWeight');
  if (obj.lineHeight !== undefined) parts.lineHeight = valueToSource(obj.lineHeight, 'lineHeight');
  if (obj.letterSpacing !== undefined) parts.letterSpacing = valueToSource(obj.letterSpacing, 'letterSpacing');
  if (obj.paragraphSpacing !== undefined) parts.paragraphSpacing = valueToSource(obj.paragraphSpacing, 'paragraphSpacing');
  if (obj.paragraphIndent !== undefined) parts.paragraphIndent = valueToSource(obj.paragraphIndent, 'paragraphIndent');
  if (obj.textCase !== undefined) parts.textCase = valueToSource(obj.textCase, 'textCase');
  if (obj.textDecoration !== undefined) parts.textDecoration = valueToSource(obj.textDecoration, 'textDecoration');
  return parts;
}

function parseSingleBoxShadowPart(obj: Record<string, unknown>): BoxShadowPart {
  const shadowType = typeof obj.type === 'string' && (obj.type === 'dropShadow' || obj.type === 'innerShadow')
    ? obj.type as 'dropShadow' | 'innerShadow'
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
  const parts: BorderParts = {};
  if (obj.color !== undefined) parts.color = valueToSource(obj.color, 'color');
  if (obj.width !== undefined) parts.width = valueToSource(obj.width, 'borderWidth');
  if (obj.style !== undefined) parts.style = valueToSource(obj.style, 'string');
  return parts;
}

// --- Color modifier (studio.tokens.modify) ---
//
// Tokens Studio stores post-processing color operations (lighten/darken/
// alpha/mix) at `$extensions.studio.tokens.modify`. The `$value` holds the
// base color (raw / reference / expression) and the extension carries the
// operation so that tooling ignorant of modifiers still sees a plausible
// base color.
//
// On import: when a `color` token has a modify extension, set modifier on the token.
// On export: when the token has a modifier, emit the operation under the extension.

const VALID_COLOR_OPERATION_TYPES = new Set(['lighten', 'darken', 'alpha', 'mix']);
const VALID_COLOR_SPACES = new Set<ColorSpace>(['srgb', 'hsl', 'lch', 'p3']);

interface StudioTokensModify {
  type: 'lighten' | 'darken' | 'alpha' | 'mix';
  value: unknown;       // amount — number, "0.2", "{ref}", or "{ref} + 1"
  space?: ColorSpace;
  color?: unknown;      // mixWith (only for type: "mix")
}

function extractModify(extensions: unknown): StudioTokensModify | undefined {
  if (typeof extensions !== 'object' || extensions === null) return undefined;
  const bag = extensions as Record<string, unknown>;
  const studio = bag['studio.tokens'];
  if (typeof studio !== 'object' || studio === null) return undefined;
  const modify = (studio as Record<string, unknown>).modify;
  if (typeof modify !== 'object' || modify === null) return undefined;

  const m = modify as Record<string, unknown>;
  if (typeof m.type !== 'string' || !VALID_COLOR_OPERATION_TYPES.has(m.type)) return undefined;
  if (m.value === undefined) return undefined;

  const space = typeof m.space === 'string' && VALID_COLOR_SPACES.has(m.space as ColorSpace)
    ? (m.space as ColorSpace)
    : 'srgb';

  return {
    type: m.type as StudioTokensModify['type'],
    value: m.value,
    space,
    color: m.color,
  };
}

function modifyToColorModifier(modify: StudioTokensModify): import('./types').ColorModifier | undefined {
  const valueStr = modifyValueToSource(modify.value);
  const space = modify.space ?? 'srgb';
  switch (modify.type) {
    case 'lighten':
    case 'darken':
    case 'alpha':
      return { type: modify.type, value: valueStr, space };
    case 'mix': {
      if (modify.color === undefined) return undefined;
      const colorStr = typeof modify.color === 'string' ? modify.color : String(modify.color);
      return { type: 'mix', value: valueStr, space, color: colorStr };
    }
  }
}

function modifyValueToSource(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number') return String(raw);
  return '0';
}

function colorModifierToModify(mod: import('./types').ColorModifier): StudioTokensModify {
  // Emit the value as a number when it's a pure numeric string (e.g. "0.2" → 0.2)
  // so that round-trips through DTCG JSON preserve the original numeric type.
  // Reference strings (e.g. "{motion.hoverShift}") are kept as strings.
  const valueOut: unknown = /^\{[^}]+\}$/.test(mod.value.trim()) ? mod.value : (
    Number.isFinite(Number(mod.value)) ? Number(mod.value) : mod.value
  );
  const base: StudioTokensModify = {
    type: mod.type,
    value: valueOut,
    space: mod.space,
  };
  if (mod.type === 'mix') {
    base.color = mod.color;
  }
  return base;
}

// --- DTCG entry ---

interface DTCGEntry {
  $type: string;
  $value: unknown;
  $description?: string;
  $extensions?: Record<string, unknown>;
}

function isDTCGEntry(obj: Record<string, unknown>): obj is Record<string, unknown> & DTCGEntry {
  return '$value' in obj && '$type' in obj && typeof obj.$type === 'string';
}

// --- Composition migration ---

const TYPOGRAPHY_KEYS = new Set([
  'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'textCase', 'textDecoration',
]);
const BORDER_KEYS = new Set(['color', 'width', 'style']);
const BOX_SHADOW_KEYS = new Set(['x', 'y', 'blur', 'spread', 'color', 'type']);

const TYPOGRAPHY_REQUIRED = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'] as const;
const BORDER_REQUIRED = ['color', 'width'] as const;
const BOX_SHADOW_REQUIRED = ['x', 'y', 'blur', 'spread', 'color'] as const;

interface CompositionMigration {
  type: CompositeVariableType | null;
  reason?: string;
}

function detectCompositionMigration(value: unknown): CompositionMigration {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { type: null };
  }
  const keys = Object.keys(value as Record<string, unknown>);
  if (keys.length === 0) return { type: null };

  const allIn = (allowed: ReadonlySet<string>): boolean => keys.every((k) => allowed.has(k));
  const hasAll = (required: readonly string[]): boolean => required.every((k) => keys.includes(k));
  const missing = (required: readonly string[]): string[] => required.filter((k) => !keys.includes(k));

  if (allIn(BOX_SHADOW_KEYS)) {
    if (hasAll(BOX_SHADOW_REQUIRED)) return { type: 'boxShadow' };
    return {
      type: null,
      reason: `Composition has shadow-shaped keys but is missing required field(s): ${missing(BOX_SHADOW_REQUIRED).join(', ')}.`,
    };
  }

  if (allIn(BORDER_KEYS)) {
    if (hasAll(BORDER_REQUIRED)) return { type: 'border' };
    return {
      type: null,
      reason: `Composition has border-shaped keys but is missing required field(s): ${missing(BORDER_REQUIRED).join(', ')}.`,
    };
  }

  if (allIn(TYPOGRAPHY_KEYS)) {
    if (hasAll(TYPOGRAPHY_REQUIRED)) return { type: 'typography' };
    return {
      type: null,
      reason: `Composition has typography-shaped keys but is missing required field(s): ${missing(TYPOGRAPHY_REQUIRED).join(', ')}.`,
    };
  }

  return { type: null };
}

// --- flattenDTCG ---

export interface FlattenResult {
  variables: Record<string, Variable>;
  report: ImportReport;
}

function emptyReport(): ImportReport {
  return { skipped: [], migrated: [] };
}

export function flattenDTCG(json: object): FlattenResult {
  const variables: Record<string, Variable> = {};
  const skipped: ImportSkippedEntry[] = [];
  const migrated: ImportMigratedEntry[] = [];

  function walk(obj: Record<string, unknown>, prefix: string): void {
    for (const [key, val] of Object.entries(obj)) {
      if (key.startsWith('$')) continue;

      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        const child = val as Record<string, unknown>;
        const path = prefix ? `${prefix}.${key}` : key;

        if (isDTCGEntry(child)) {
          const sourceType = child.$type;

          if (SKIPPED_DTCG_TYPES.has(sourceType)) {
            skipped.push({
              path,
              type: sourceType,
              reason: `'${sourceType}' tokens aren't supported — token skipped on import.`,
            });
            continue;
          }

          if (sourceType === 'composition') {
            const migration = detectCompositionMigration(child.$value);
            if (migration.type === null) {
              const compKeys = (typeof child.$value === 'object' && child.$value !== null && !Array.isArray(child.$value))
                ? Object.keys(child.$value as Record<string, unknown>).join(', ')
                : '';
              const fallbackReason = compKeys
                ? `Composition with keys [${compKeys}] doesn't match typography/border/boxShadow — token skipped.`
                : `Empty or invalid composition — token skipped.`;
              skipped.push({
                path,
                type: 'composition',
                reason: migration.reason ?? fallbackReason,
              });
              continue;
            }

            const value = parseTokenValue(child.$value, migration.type);
            const variable: Variable = { name: key, type: migration.type, value };
            if (typeof child.$description === 'string') variable.description = child.$description;
            variables[path] = variable;
            migrated.push({
              path,
              fromType: 'composition',
              toType: migration.type,
            });
            continue;
          }

          const type = dtcgToInternalType(sourceType);

          if (sourceType === 'shadow') {
            migrated.push({ path, fromType: 'shadow', toType: 'boxShadow' });
          }

          let value: AnyToken;
          if (type === 'color') {
            const modify = extractModify(child.$extensions);
            const baseToken = parsePrimitiveToken(child.$value, 'color') as import('./types').PrimitiveToken<'color'>;
            if (modify) {
              const modifier = modifyToColorModifier(modify);
              if (modifier) {
                value = { ...baseToken, modifier };
              } else {
                value = baseToken;
              }
            } else {
              value = baseToken;
            }
          } else {
            value = parseTokenValue(child.$value, type);
          }

          const variable: Variable = { name: key, type, value };

          if (typeof child.$description === 'string') {
            variable.description = child.$description;
          }

          const scopes = child.$extensions && (child.$extensions as Record<string, unknown>).scopes;
          if (Array.isArray(scopes)) {
            variable.scopes = scopes as string[];
          }

          variables[path] = variable;
        } else {
          walk(child, path);
        }
      }
    }
  }

  walk(json as Record<string, unknown>, '');
  return { variables, report: { skipped, migrated } };
}

// --- unflattenToJSON ---

export function unflattenToJSON(variables: Record<string, Variable>): object {
  const root: Record<string, unknown> = {};

  for (const [path, variable] of Object.entries(variables)) {
    const parts = path.split('.');
    let current = root;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!(part in current) || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    const entry: Record<string, unknown> = {
      $value: serializeToken(variable.value, variable.type),
      $type: internalToDtcgType(variable.type),
    };

    if (variable.description) {
      entry.$description = variable.description;
    }

    const extensions: Record<string, unknown> = {};
    if (variable.scopes && variable.scopes.length > 0) {
      extensions.scopes = variable.scopes;
    }

    // Emit color modifier as studio.tokens.modify extension
    const tok = variable.value as Record<string, unknown>;
    if (variable.type === 'color' && tok.modifier) {
      const mod = tok.modifier as import('./types').ColorModifier;
      extensions['studio.tokens'] = { modify: colorModifierToModify(mod) };
    }

    if (Object.keys(extensions).length > 0) {
      entry.$extensions = extensions;
    }

    const lastPart = parts[parts.length - 1]!;
    current[lastPart] = entry;
  }

  return root;
}

// --- VariableStore serialization ---

export function serializeVariableStore(store: VariableStore): SerializedVariableStore {
  const sets: SerializedVariableStore['sets'] = {};
  for (const [id, set] of store.getSets()) {
    sets[id] = {
      name: set.name,
      variables: unflattenToJSON(set.variables),
    };
  }

  const modes: SerializedVariableStore['modes'] = {};
  for (const [id, mode] of store.getVariableModes()) {
    modes[id] = structuredClone(mode);
  }

  const collections: SerializedVariableStore['collections'] = {};
  for (const [id, collection] of store.getVariableCollections()) {
    collections[id] = structuredClone(collection);
  }

  const activeModes: Record<string, string> = {};
  for (const [collectionId, modeId] of store.getActiveVariableModes()) {
    activeModes[collectionId] = modeId;
  }

  const result: SerializedVariableStore = { sets, modes, collections, activeModes };
  const baseFontSize = store.getBaseFontSize();
  if (baseFontSize !== 16) {
    result.metadata = { baseFontSize };
  }
  return result;
}

/**
 * Apply a `SerializedVariableStore` payload into the provided store.
 */
export function deserializeIntoVariableStore(
  store: VariableStore,
  data: SerializedVariableStore,
): ImportReport {
  const report = emptyReport();

  for (const [id, setData] of Object.entries(data.sets)) {
    const flat = flattenDTCG(setData.variables);
    const variables: Record<string, Variable> = {};
    for (const [path, variable] of Object.entries(flat.variables)) {
      variables[path] = specializeDTCGDimension(variable);
    }
    const set: VariableSet = { id, name: setData.name, variables };
    store.addSet(set);
    report.skipped.push(...flat.report.skipped);
    report.migrated.push(...flat.report.migrated);
  }

  for (const [, collection] of Object.entries(data.collections)) {
    store.addVariableCollection(structuredClone(collection));
  }

  for (const [, mode] of Object.entries(data.modes)) {
    store.addVariableMode(structuredClone(mode));
  }

  for (const [collectionId, modeId] of Object.entries(data.activeModes)) {
    store.setActiveVariableMode(collectionId, modeId);
  }

  if (typeof data.metadata?.baseFontSize === 'number') {
    store.setBaseFontSize(data.metadata.baseFontSize);
  }

  return report;
}

// Legacy compat exports used by web app (parseTypedValue / serializeTypedValue)
// These bridge the old TypedValue serialization format to the new Token format.

export function parseTypedValue(value: unknown, type: VariableType): AnyToken {
  return parseTokenValue(value, type);
}

export function serializeTypedValue(token: AnyToken, type: VariableType): unknown {
  return serializeToken(token, type);
}
