import { isRGBA, rgbaToHex, rgbaToHex8, hexToRgba } from '@repo/paint';
import type { VariableStore } from './VariableStore';
import { specializeDTCGDimension } from './dtcg-import';
import {
  isCompositeType,
  type TypedValue,
  type VariableType,
  type CompositeVariableType,
  type Variable,
  type VariableSet,
  type SerializedVariableStore,
  type TypographyValue,
  type BoxShadowValue,
  type BorderValue,
  type ColorOperation,
  type ColorSpace,
  type ImportReport,
  type ImportSkippedEntry,
  type ImportMigratedEntry,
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
 * import. Includes both currently-removed atomics (`duration`, `cubicBezier`)
 * and composites (`transition`, `gradient`) plus the legacy `composition`
 * type — composition is migrated when its shape matches typography / border /
 * boxShadow, and skipped otherwise.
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

/** Types where `{ref} + expr` is parsed as a math expression. String-like types skip this. */
const NUMERIC_EXPRESSION_TYPES = new Set<string>([
  'number', 'dimension', 'opacity', 'fontWeight',
]);

// --- Regex patterns ---

const PURE_REF_REGEX = /^\{([^}]+)\}$/;
const HAS_REF_REGEX = /\{[^}]+\}/;
const HAS_ARITHMETIC_REGEX = /[+\-*/]/;

// --- serializeTypedValue ---

export function serializeTypedValue(tv: TypedValue<VariableType>, type: VariableType): unknown {
  switch (tv.kind) {
    case 'raw':
      if (type === 'color' && isRGBA(tv.value)) {
        return tv.value.a < 1 ? rgbaToHex8(tv.value) : rgbaToHex(tv.value);
      }
      return tv.value;
    case 'reference':
      return `{${tv.path}}`;
    case 'expression':
      return tv.expr;
    case 'modifier':
      // The `$value` of a modifier is the serialized base. The operation
      // itself is emitted via `$extensions.studio.tokens.modify`
      // (see serializeModifyExtension / buildDTCGEntry below).
      return serializeTypedValue(tv.base, 'color');
  }
}

// --- parseTypedValue ---

// TypedValue<T> construction boundary — TS can't infer generic conditional types,
// so `as TypedValue<T>` casts at return points are justified here.
export function parseTypedValue<T extends VariableType>(
  value: unknown,
  type: T,
): TypedValue<T> {
  if (typeof value === 'string') {
    // Pure reference: exactly {path} with no extra content
    const refMatch = value.match(PURE_REF_REGEX);
    if (refMatch) {
      return { kind: 'reference', path: refMatch[1], expectedType: type } as TypedValue<T>;
    }

    // Expression: contains {ref} AND arithmetic operators outside braces.
    // Only for numeric types — string types with {ref} in URLs (e.g., {host}/path) must not be parsed as expressions.
    if (NUMERIC_EXPRESSION_TYPES.has(type) && HAS_REF_REGEX.test(value)) {
      const withoutRefs = value.replace(/\{[^}]+\}/g, '');
      if (HAS_ARITHMETIC_REGEX.test(withoutRefs)) {
        return { kind: 'expression', expr: value, expectedType: type } as TypedValue<T>;
      }
    }

    // Color type → parse hex
    if (type === 'color') {
      return { kind: 'raw', value: hexToRgba(value) } as TypedValue<T>;
    }

    // Plain string
    return { kind: 'raw', value } as TypedValue<T>;
  }

  // Pass through non-string values as raw
  return { kind: 'raw', value } as TypedValue<T>;
}

// --- Composite parsing helpers ---

function parseTypographyValue(obj: Record<string, unknown>): TypographyValue {
  const result: TypographyValue = {
    fontFamily: parseTypedValue(obj.fontFamily, 'fontFamily'),
    fontSize: parseTypedValue(obj.fontSize, 'dimension'),
    fontWeight: parseTypedValue(obj.fontWeight, 'fontWeight'),
    lineHeight: parseTypedValue(obj.lineHeight, 'dimension'),
    letterSpacing: parseTypedValue(obj.letterSpacing, 'dimension'),
  };
  if (obj.paragraphSpacing !== undefined) result.paragraphSpacing = parseTypedValue(obj.paragraphSpacing, 'dimension');
  if (obj.textCase !== undefined) result.textCase = parseTypedValue(obj.textCase, 'textCase');
  if (obj.textDecoration !== undefined) result.textDecoration = parseTypedValue(obj.textDecoration, 'textDecoration');
  return result;
}

function parseSingleBoxShadow(obj: Record<string, unknown>): BoxShadowValue {
  const shadowType = typeof obj.type === 'string' && (obj.type === 'dropShadow' || obj.type === 'innerShadow')
    ? obj.type
    : 'dropShadow';
  return {
    x: parseTypedValue(obj.x, 'dimension'),
    y: parseTypedValue(obj.y, 'dimension'),
    blur: parseTypedValue(obj.blur, 'dimension'),
    spread: parseTypedValue(obj.spread, 'dimension'),
    color: parseTypedValue(obj.color, 'color'),
    type: shadowType,
  };
}

function parseBoxShadowValue(value: unknown): BoxShadowValue | BoxShadowValue[] {
  if (Array.isArray(value)) {
    return value.map((item) => parseSingleBoxShadow(asRecord(item)));
  }
  return parseSingleBoxShadow(asRecord(value));
}

function parseBorderValue(obj: Record<string, unknown>): BorderValue {
  const style = typeof obj.style === 'string' && (obj.style === 'solid' || obj.style === 'dashed' || obj.style === 'dotted')
    ? obj.style
    : 'solid';
  return {
    color: parseTypedValue(obj.color, 'color'),
    width: parseTypedValue(obj.width, 'dimension'),
    style,
  };
}

// TypedValue construction boundary — `as TypedValue<VariableType>` is needed because
// composite raw values (TypographyValue, etc.) aren't in ResolvedValueFor<T>.
function parseCompositeValue(
  value: unknown,
  type: CompositeVariableType,
): TypedValue<VariableType> {
  const obj = asRecord(value);
  switch (type) {
    case 'typography':
      return { kind: 'raw', value: parseTypographyValue(obj) } as TypedValue<VariableType>;
    case 'boxShadow':
      return { kind: 'raw', value: parseBoxShadowValue(value) } as TypedValue<VariableType>;
    case 'border':
      return { kind: 'raw', value: parseBorderValue(obj) } as TypedValue<VariableType>;
  }
}

// --- Composite serialization helpers ---

// Composite serialization switch — `tv.value` is typed as ResolvedValueFor<VariableType>
// but holds authoring composite types. The switch on `type` ensures correct narrowing.
function serializeCompositeValue(tv: TypedValue<VariableType>, type: CompositeVariableType): unknown {
  // References and expressions serialize the same way
  if (tv.kind === 'reference') return `{${tv.path}}`;
  if (tv.kind === 'expression') return tv.expr;
  // `modifier` is only defined on color TypedValues, not composites — but TS
  // widens `tv` to the whole color-union here, so guard for exhaustiveness.
  if (tv.kind !== 'raw') return undefined;

  const rawValue = tv.value;
  switch (type) {
    case 'typography':
      return serializeTypographyValue(rawValue as TypographyValue);
    case 'boxShadow': {
      const val = rawValue as BoxShadowValue | BoxShadowValue[];
      if (Array.isArray(val)) return val.map(serializeSingleBoxShadow);
      return serializeSingleBoxShadow(val);
    }
    case 'border':
      return serializeBorderValue(rawValue as BorderValue);
  }
}

function serializeTypographyValue(val: TypographyValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  result.fontFamily = serializeTypedValue(val.fontFamily, 'fontFamily');
  result.fontSize = serializeTypedValue(val.fontSize, 'dimension');
  result.fontWeight = serializeTypedValue(val.fontWeight, 'fontWeight');
  result.lineHeight = serializeTypedValue(val.lineHeight, 'dimension');
  result.letterSpacing = serializeTypedValue(val.letterSpacing, 'dimension');
  if (val.paragraphSpacing !== undefined) result.paragraphSpacing = serializeTypedValue(val.paragraphSpacing, 'dimension');
  if (val.textCase !== undefined) result.textCase = serializeTypedValue(val.textCase, 'textCase');
  if (val.textDecoration !== undefined) result.textDecoration = serializeTypedValue(val.textDecoration, 'textDecoration');
  return result;
}

function serializeSingleBoxShadow(val: BoxShadowValue): Record<string, unknown> {
  return {
    x: serializeTypedValue(val.x, 'dimension'),
    y: serializeTypedValue(val.y, 'dimension'),
    blur: serializeTypedValue(val.blur, 'dimension'),
    spread: serializeTypedValue(val.spread, 'dimension'),
    color: serializeTypedValue(val.color, 'color'),
    type: val.type,
  };
}

function serializeBorderValue(val: BorderValue): Record<string, unknown> {
  return {
    color: serializeTypedValue(val.color, 'color'),
    width: serializeTypedValue(val.width, 'dimension'),
    style: val.style,
  };
}

// --- Color modifier (studio.tokens.modify) ---
//
// Tokens Studio stores post-processing color operations (lighten/darken/
// alpha/mix) at `$extensions.studio.tokens.modify`. The `$value` holds the
// base color (raw / reference / expression) and the extension carries the
// operation so that tooling ignorant of modifiers still sees a plausible
// base color.
//
// On import: when a `color` token has a modify extension, wrap the parsed
// base in a `{ kind: 'modifier', base, operation }` TypedValue.
// On export: when the TypedValue is a modifier, emit the base under $value
// and the operation under the extension.

const VALID_COLOR_OPERATION_TYPES = new Set(['lighten', 'darken', 'alpha', 'mix']);
const VALID_COLOR_SPACES = new Set<ColorSpace>(['srgb', 'hsl', 'lch', 'p3']);

interface StudioTokensModify {
  type: 'lighten' | 'darken' | 'alpha' | 'mix';
  value: unknown;       // amount — number, "0.2", "{ref}", or "{ref} + 1"
  space?: ColorSpace;
  color?: unknown;      // mixWith (only for type: "mix")
}

/**
 * Pull a StudioTokensModify out of an arbitrary `$extensions` bag, if one
 * exists and is well-formed. Unknown operation types or missing `value`
 * return undefined so the caller falls back to the raw base color.
 */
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

/**
 * Parse a `modify.value` field (the modifier amount) into a TypedValue<'number'>.
 * Tokens Studio commonly stores amounts as strings ("0.2") — coerce plain
 * numeric strings to raw numbers so downstream resolution works without an
 * expression evaluator.
 */
function parseModifyAmount(raw: unknown): TypedValue<'number'> {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    // Plain numeric literal: "0.2", "-1", "1e-3" etc.
    if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(trimmed)) {
      return { kind: 'raw', value: Number(trimmed) };
    }
  }
  return parseTypedValue(raw, 'number');
}

/** Build a ColorOperation from a StudioTokensModify record. */
function modifyToOperation(modify: StudioTokensModify): ColorOperation | undefined {
  const amount = parseModifyAmount(modify.value);
  const space = modify.space ?? 'srgb';
  switch (modify.type) {
    case 'lighten':
    case 'darken':
    case 'alpha':
      return { type: modify.type, amount, space };
    case 'mix': {
      if (modify.color === undefined) return undefined;
      const mixWith = parseTypedValue(modify.color, 'color');
      return { type: 'mix', amount, space, mixWith };
    }
  }
}

/** Serialize a ColorOperation back into a StudioTokensModify record. */
function operationToModify(op: ColorOperation): StudioTokensModify {
  const base: StudioTokensModify = {
    type: op.type,
    value: serializeTypedValue(op.amount, 'number'),
    space: op.space,
  };
  if (op.type === 'mix') {
    base.color = serializeTypedValue(op.mixWith, 'color');
  }
  return base;
}

// --- DTCG type mapping ---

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
//
// Tokens Studio's `composition` type is a free-form bag — `{ fontSize, color,
// padding, … }`. It's marked as legacy in TS docs and we don't carry it as
// a first-class type. On import we try to recognise the three current
// composite shapes (`typography` / `border` / `boxShadow`); if the bag fits
// any of them, the token is migrated and a row is added to the import
// report. Anything else is skipped with the offending keys reported back.

// Allowed key sets — used to gate the *shape* of a composition bag against
// the target composite. Migration also enforces a per-target REQUIRED key
// subset below, so an under-populated shape (e.g. `{ color }` alone) doesn't
// produce a half-built token with `undefined` sub-values.
const TYPOGRAPHY_KEYS = new Set([
  'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'textCase', 'textDecoration',
]);
const BORDER_KEYS = new Set(['color', 'width', 'style']);
const BOX_SHADOW_KEYS = new Set(['x', 'y', 'blur', 'spread', 'color', 'type']);

// Required-key floors per composite. Mirrors the non-optional fields on
// `TypographyValue` / `BorderValue` / `BoxShadowValue` — the parser would
// otherwise silently fall back to `parseTypedValue(undefined, …)` and emit
// `{ kind: 'raw', value: undefined }`, which the resolver can't handle.
const TYPOGRAPHY_REQUIRED = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing'] as const;
const BORDER_REQUIRED = ['color', 'width'] as const; // style has a 'solid' default
const BOX_SHADOW_REQUIRED = ['x', 'y', 'blur', 'spread', 'color'] as const;

interface CompositionMigration {
  /** The current composite type the composition fits, or null if no match. */
  type: CompositeVariableType | null;
  /** Reason returned to the import report when migration is rejected. */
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

  // boxShadow: keys ⊂ allowed AND every required field present.
  if (allIn(BOX_SHADOW_KEYS)) {
    if (hasAll(BOX_SHADOW_REQUIRED)) return { type: 'boxShadow' };
    return {
      type: null,
      reason: `Composition has shadow-shaped keys but is missing required field(s): ${missing(BOX_SHADOW_REQUIRED).join(', ')}.`,
    };
  }

  // border: keys ⊂ allowed AND every required field present.
  if (allIn(BORDER_KEYS)) {
    if (hasAll(BORDER_REQUIRED)) return { type: 'border' };
    return {
      type: null,
      reason: `Composition has border-shaped keys but is missing required field(s): ${missing(BORDER_REQUIRED).join(', ')}.`,
    };
  }

  // typography: keys ⊂ allowed AND every required field present.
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

/**
 * Result of flattening a DTCG / Tokens Studio JSON tree. The map of variables
 * is the importable payload; the report carries diagnostics for token types
 * we no longer carry (`composition`, `transition`, `gradient`, `duration`,
 * `cubicBezier`) so callers can surface what was migrated or skipped.
 */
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
      // Skip DTCG meta keys
      if (key.startsWith('$')) continue;

      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        const child = val as Record<string, unknown>;
        const path = prefix ? `${prefix}.${key}` : key;

        if (isDTCGEntry(child)) {
          // child is now narrowed to DTCGEntry — direct property access.
          const sourceType = child.$type;

          // Token types we deliberately don't carry — record + skip.
          if (SKIPPED_DTCG_TYPES.has(sourceType)) {
            skipped.push({
              path,
              type: sourceType,
              reason: `'${sourceType}' tokens aren't supported — token skipped on import.`,
            });
            continue;
          }

          // `composition` is legacy in Tokens Studio. Try to migrate the
          // bag to typography / border / boxShadow if its keys match.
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

            const value = parseCompositeValue(child.$value, migration.type);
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

          // Translate plural/legacy DTCG aliases (`fontSizes`, `text`,
          // `shadow`) to the canonical internal VariableType before any
          // downstream parsing.
          const type = dtcgToInternalType(sourceType);

          // Track when we needed to alias the source type so callers can
          // display "imported as X" in the report.
          if (sourceType === 'shadow') {
            migrated.push({ path, fromType: 'shadow', toType: 'boxShadow' });
          }

          // Check for a studio.tokens.modify extension on color tokens — if
          // present, wrap the parsed base in a modifier TypedValue.
          let value: Variable['value'];
          if (type === 'color') {
            const modify = extractModify(child.$extensions);
            if (modify) {
              const base = parseTypedValue(child.$value, 'color');
              const operation = modifyToOperation(modify);
              if (operation) {
                value = { kind: 'modifier', base, operation } as Variable['value'];
              } else {
                value = base as Variable['value'];
              }
            } else {
              value = parseTypedValue(child.$value, 'color') as Variable['value'];
            }
          } else if (isCompositeType(type)) {
            value = parseCompositeValue(child.$value, type);
          } else {
            value = parseTypedValue(child.$value, type);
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
          // This is a group — recurse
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

    // Create nested group objects for all parts except the last
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!(part in current) || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    // Build the DTCG entry — isCompositeType narrows variable.type to CompositeVariableType.
    // Emit the DTCG-conventional plural name (`fontSizes`) so Tokens Studio
    // round-trips cleanly; non-mapped types pass through unchanged.
    const entry: Record<string, unknown> = {
      $value: isCompositeType(variable.type)
        ? serializeCompositeValue(variable.value, variable.type)
        : serializeTypedValue(variable.value, variable.type),
      $type: internalToDtcgType(variable.type),
    };

    if (variable.description) {
      entry.$description = variable.description;
    }

    // Collect $extensions. Color modifiers emit `studio.tokens.modify`
    // alongside the regular `scopes` extension.
    const extensions: Record<string, unknown> = {};
    if (variable.scopes && variable.scopes.length > 0) {
      extensions.scopes = variable.scopes;
    }
    if (variable.type === 'color' && variable.value.kind === 'modifier') {
      extensions['studio.tokens'] = { modify: operationToModify(variable.value.operation) };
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
 * Apply a `SerializedVariableStore` payload into the provided store. The caller
 * constructs the store (e.g. the live `WorkspaceDoc` store, or a standalone
 * store from `@repo/engine/testing`) and is responsible for wrapping this call
 * in a transaction if the writes should be undoable.
 *
 * Returns an aggregated `ImportReport` over every set in the payload —
 * captures legacy/unsupported token types that were migrated to a current
 * type or skipped. UI surfaces this so the user knows what changed during
 * import.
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
