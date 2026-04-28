import type { RGBA } from '@repo/paint';

// --- Variable type discriminants ---

export type AtomicVariableType =
  | 'color' | 'number' | 'boolean' | 'string'
  | 'dimension' | 'opacity'
  | 'sizing' | 'spacing'
  | 'borderRadius' | 'borderWidth'
  | 'fontSize' | 'lineHeight' | 'letterSpacing'
  | 'paragraphSpacing' | 'paragraphIndent'
  | 'fontFamily' | 'fontWeight'
  | 'textCase' | 'textDecoration'
  | 'asset' | 'other';

export type CompositeVariableType =
  | 'typography' | 'boxShadow' | 'border';

export type VariableType = AtomicVariableType | CompositeVariableType;

// --- TypedValue<T> — type-safe variable values ---

/**
 * Color space used by ColorOperation. `srgb`/`hsl`/`lch` map to culori
 * native modes; `p3` round-trips through culori's `p3` mode for mix.
 *
 * NOTE: lighten/darken always use OKLCH internally (perceptually uniform —
 * produces better-looking results across the board) and ignore `space`.
 * Only `mix` honours the requested space via culori.interpolate. This is
 * documented in applyColorOperation.
 */
export type ColorSpace = 'srgb' | 'hsl' | 'lch' | 'p3';

/**
 * A post-processing operation applied to a base color TypedValue to produce
 * a derived color. Matches Tokens Studio's `$extensions.studio.tokens.modify`
 * convention on export.
 *
 * `amount` is itself a `TypedValue<'number'>` so modifiers can reference
 * other variables (e.g. a "hover" alpha variable).
 */
export type ColorOperation =
  | { type: 'lighten'; amount: TypedValue<'number'>; space: ColorSpace }
  | { type: 'darken'; amount: TypedValue<'number'>; space: ColorSpace }
  | { type: 'alpha'; amount: TypedValue<'number'>; space: ColorSpace }
  | { type: 'mix'; amount: TypedValue<'number'>; space: ColorSpace; mixWith: TypedValue<'color'> };

export type TypedValue<T extends VariableType> = T extends 'color'
  ? (
      | { kind: 'raw'; value: ResolvedValueFor<T> }
      | { kind: 'reference'; path: string; expectedType: T }
      | { kind: 'expression'; expr: string; expectedType: T }
      | { kind: 'modifier'; base: TypedValue<'color'>; operation: ColorOperation }
    )
  : (
      | { kind: 'raw'; value: ResolvedValueFor<T> }
      | { kind: 'reference'; path: string; expectedType: T }
      | { kind: 'expression'; expr: string; expectedType: T }
    );

// Maps variable type → concrete raw value type
// For composites: raw = AUTHORING format (with nested TypedValue fields)
// Resolution produces separate RESOLVED types
export type ResolvedValueFor<T extends VariableType> =
  T extends 'color' ? RGBA :
  T extends 'dimension' | 'sizing' | 'spacing' | 'borderRadius' | 'borderWidth' | 'fontSize' | 'lineHeight' | 'letterSpacing' | 'paragraphSpacing' | 'paragraphIndent' ? number :
  T extends 'number' ? number :
  T extends 'opacity' ? number :
  T extends 'boolean' ? boolean :
  T extends 'string' ? string :
  T extends 'fontFamily' ? string | string[] :
  T extends 'fontWeight' ? number | string :
  T extends 'textCase' ? 'none' | 'uppercase' | 'lowercase' | 'capitalize' :
  T extends 'textDecoration' ? 'none' | 'underline' | 'strikethrough' :
  T extends 'asset' ? string :
  T extends 'other' ? string :
  T extends 'typography' ? TypographyValue :
  T extends 'boxShadow' ? BoxShadowValue | BoxShadowValue[] :
  T extends 'border' ? BorderValue :
  never;

// Union of all possible RESOLVED values (output of resolution)
export type ResolvedValue =
  | RGBA | number | boolean | string | string[]
  | ResolvedTypographyValue | ResolvedBoxShadowValue | ResolvedBoxShadowValue[]
  | ResolvedBorderValue;

// --- Resolved composite types (OUTPUT of resolution — concrete values) ---

export interface ResolvedTypographyValue {
  fontFamily: string | string[];
  fontSize: number;
  fontWeight: number | string;
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing?: number;
  textCase?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  textDecoration?: 'none' | 'underline' | 'strikethrough';
}

export interface ResolvedBoxShadowValue {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: RGBA;
  type: 'dropShadow' | 'innerShadow';
}

export interface ResolvedBorderValue {
  color: RGBA;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
}

// --- Authoring composite types (INPUT/storage — fields are TypedValue<T>) ---

export interface TypographyValue {
  fontFamily: TypedValue<'fontFamily'>;
  fontSize: TypedValue<'dimension'>;
  fontWeight: TypedValue<'fontWeight'>;
  lineHeight: TypedValue<'dimension'>;
  letterSpacing: TypedValue<'dimension'>;
  paragraphSpacing?: TypedValue<'dimension'>;
  textCase?: TypedValue<'textCase'>;
  textDecoration?: TypedValue<'textDecoration'>;
}

export interface BoxShadowValue {
  x: TypedValue<'dimension'>;
  y: TypedValue<'dimension'>;
  blur: TypedValue<'dimension'>;
  spread: TypedValue<'dimension'>;
  color: TypedValue<'color'>;
  type: 'dropShadow' | 'innerShadow';
}

export interface BorderValue {
  color: TypedValue<'color'>;
  width: TypedValue<'dimension'>;
  style: 'solid' | 'dashed' | 'dotted';
}

// --- Variable ---

export interface Variable {
  name: string;
  value: TypedValue<VariableType>;
  type: VariableType;
  description?: string;
  scopes?: string[];
}

// --- Variable Set ---

export interface VariableSet {
  id: string;
  name: string;
  variables: Record<string, Variable>;
}

// --- Modes ---

export interface ModeSetConfig {
  setId: string;
  status: 'enabled' | 'source' | 'disabled';
}

export interface VariableMode {
  id: string;
  name: string;
  group: string;
  selectedSets: ModeSetConfig[];
}

export interface VariableCollection {
  id: string;
  name: string;
  modeIds: string[];
}

// --- Set status ---

export type SetStatus = 'enabled' | 'source' | 'disabled';

// --- Snapshot ---

export interface VariableStoreSnapshot {
  sets: Map<string, VariableSet>;
  modes: Map<string, VariableMode>;
  collections: Map<string, VariableCollection>;
  activeModes: Map<string, string>;
  setOrder: string[];
  setStatuses: Map<string, SetStatus>;
  /** Base font size (px) used by rem-unit resolution. Defaults to 16. */
  baseFontSize?: number;
}

// --- Scoping ---
//
// Scopes restrict where a variable shows up in the canvas-side picker.
// The strings are also what `.tokens.json` files carry inside
// `$extensions.scopes` — same vocabulary across import / export.
//
// `ALL_FILLS` and `ALL_STROKES` are aggregate aliases that subsume the
// individual fill / stroke scopes; `ALL_SCOPES` means "every applicable
// slot"; `NONE` collapses to an empty scope list (= unrestricted) on
// export.

/** Numeric scopes — apply to FLOAT-resolved variables (dimension family, opacity, fontWeight). */
export type DimensionScope =
  | 'CORNER_RADIUS'
  | 'WIDTH_HEIGHT'
  | 'GAP'
  | 'OPACITY'
  | 'STROKE_FLOAT'
  | 'EFFECT_FLOAT'
  | 'FONT_WEIGHT'
  | 'FONT_SIZE'
  | 'LINE_HEIGHT'
  | 'LETTER_SPACING'
  | 'PARAGRAPH_SPACING'
  | 'PARAGRAPH_INDENT';

/** Color scopes — apply to COLOR-resolved variables. */
export type ColorScope =
  | 'ALL_FILLS'
  | 'FRAME_FILL'
  | 'SHAPE_FILL'
  | 'TEXT_FILL'
  | 'ALL_STROKES'
  | 'STROKE_COLOR'
  | 'EFFECT_COLOR';

/** String scopes — apply to STRING-resolved variables. */
export type StringScope =
  | 'TEXT_CONTENT'
  | 'FONT_FAMILY'
  | 'FONT_STYLE';

/** Generic scopes — apply across resolved-types. */
export type GeneralScope = 'ALL_SCOPES' | 'NONE';

/** Every scope string a variable can carry. */
export type VariableScope = DimensionScope | ColorScope | StringScope | GeneralScope;

// --- Defaults ---

/** Default TypedValue for each variable type. */
export function getDefaultValue(type: VariableType): TypedValue<VariableType> {
  switch (type) {
    case 'color':
      return { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } };
    case 'dimension':
    case 'number':
    case 'opacity':
    case 'sizing':
    case 'spacing':
    case 'borderRadius':
    case 'borderWidth':
    case 'fontSize':
    case 'lineHeight':
    case 'letterSpacing':
    case 'paragraphSpacing':
    case 'paragraphIndent':
      return { kind: 'raw', value: 0 };
    case 'boolean':
      return { kind: 'raw', value: false };
    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return { kind: 'raw', value: '' };
    case 'fontWeight':
      return { kind: 'raw', value: 400 };
    case 'textCase':
      return { kind: 'raw', value: 'none' };
    case 'textDecoration':
      return { kind: 'raw', value: 'none' };
    case 'typography':
      return {
        kind: 'raw',
        value: {
          fontFamily: { kind: 'raw', value: 'Inter' },
          fontSize: { kind: 'raw', value: 16 },
          fontWeight: { kind: 'raw', value: 400 },
          lineHeight: { kind: 'raw', value: 24 },
          letterSpacing: { kind: 'raw', value: 0 },
        },
      } as TypedValue<VariableType>;
    case 'boxShadow':
      return {
        kind: 'raw',
        value: {
          x: { kind: 'raw', value: 0 },
          y: { kind: 'raw', value: 4 },
          blur: { kind: 'raw', value: 8 },
          spread: { kind: 'raw', value: 0 },
          color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 0.25 } },
          type: 'dropShadow',
        },
      } as TypedValue<VariableType>;
    case 'border':
      return {
        kind: 'raw',
        value: {
          color: { kind: 'raw', value: { r: 0, g: 0, b: 0, a: 1 } },
          width: { kind: 'raw', value: 1 },
          style: 'solid',
        },
      } as TypedValue<VariableType>;
    default:
      // Defensive fallback — TS narrows `type` to `never` here, but legacy
      // workspaces may have stored variables whose `type` field is a string
      // we no longer carry (e.g. 'composition'). Returning a benign empty
      // string keeps the editor mountable instead of crashing on
      // `getDefaultValue(legacyType)` paths.
      return { kind: 'raw', value: '' } as TypedValue<VariableType>;
  }
}

// --- Composite type detection ---

/** Set of composite variable types. */
export const COMPOSITE_VARIABLE_TYPES: ReadonlySet<VariableType> = new Set<CompositeVariableType>([
  'typography', 'boxShadow', 'border',
]);

/** Type guard for composite variable types. */
export function isCompositeType(type: VariableType): type is CompositeVariableType {
  return COMPOSITE_VARIABLE_TYPES.has(type);
}

// --- Type guards ---

/** Check if a value is a TypedValue (has kind: 'raw' | 'reference' | 'expression' | 'modifier'). */
export function isTypedValue(v: unknown): v is TypedValue<VariableType> {
  if (typeof v !== 'object' || v === null || !('kind' in v)) return false;
  const kind = (v as { kind: unknown }).kind;
  return kind === 'raw' || kind === 'reference' || kind === 'expression' || kind === 'modifier';
}

/** All dimension-family subtypes (and the legacy umbrella) treated uniformly by numeric resolvers. */
export const DIMENSION_SUBTYPES = [
  'dimension',
  'sizing', 'spacing',
  'borderRadius', 'borderWidth',
  'fontSize', 'lineHeight', 'letterSpacing',
  'paragraphSpacing', 'paragraphIndent',
] as const;

export type DimensionSubtype = typeof DIMENSION_SUBTYPES[number];

export function isDimensionSubtype(type: string): type is DimensionSubtype {
  return (DIMENSION_SUBTYPES as readonly string[]).includes(type);
}

// --- New Token model (source-as-string AST) ---

export type ColorModifier =
  | { type: 'lighten'; value: string; space: ColorSpace }
  | { type: 'darken';  value: string; space: ColorSpace }
  | { type: 'alpha';   value: string; space: ColorSpace }
  | { type: 'mix';     value: string; space: ColorSpace; color: string };

export type ModifiableType = 'color';

export type ModifierFor<T extends ModifiableType> =
  T extends 'color' ? ColorModifier : never;

export type PrimitiveTokenType = Exclude<VariableType, CompositeVariableType>;

export type PrimitiveToken<T extends PrimitiveTokenType> =
  T extends ModifiableType
    ? { type: T; source: string; modifier?: ModifierFor<T> }
    : { type: T; source: string; modifier?: never };

export type TypographyParts = {
  fontFamily?: string;
  fontSize?: string;
  fontWeight?: string;
  lineHeight?: string;
  letterSpacing?: string;
  paragraphSpacing?: string;
  paragraphIndent?: string;
  textCase?: string;
  textDecoration?: string;
};

export type BorderParts = {
  color?: string;
  width?: string;
  style?: string;
};

export type BoxShadowPart = {
  type: 'innerShadow' | 'dropShadow';
  color: string;
  x: string;
  y: string;
  blur: string;
  spread: string;
  blendMode?: string;
};

export type PartsFor<T extends CompositeVariableType> =
  T extends 'typography' ? TypographyParts
  : T extends 'border'   ? BorderParts
  : T extends 'boxShadow' ? BoxShadowPart | BoxShadowPart[]
  : never;

export type CompositeToken<T extends CompositeVariableType> = {
  type: T;
} & (
  | { source: string; parts?: never }
  | { parts: PartsFor<T>; source?: never }
);

export type AnyToken =
  | PrimitiveToken<'color'>
  | PrimitiveToken<'dimension'>
  | PrimitiveToken<'sizing'>
  | PrimitiveToken<'spacing'>
  | PrimitiveToken<'borderRadius'>
  | PrimitiveToken<'borderWidth'>
  | PrimitiveToken<'fontSize'>
  | PrimitiveToken<'lineHeight'>
  | PrimitiveToken<'letterSpacing'>
  | PrimitiveToken<'paragraphSpacing'>
  | PrimitiveToken<'paragraphIndent'>
  | PrimitiveToken<'fontFamily'>
  | PrimitiveToken<'fontWeight'>
  | PrimitiveToken<'textCase'>
  | PrimitiveToken<'textDecoration'>
  | PrimitiveToken<'opacity'>
  | PrimitiveToken<'number'>
  | PrimitiveToken<'boolean'>
  | PrimitiveToken<'string'>
  | PrimitiveToken<'asset'>
  | PrimitiveToken<'other'>
  | CompositeToken<'typography'>
  | CompositeToken<'border'>
  | CompositeToken<'boxShadow'>;

// --- Import report (DTCG / Tokens Studio import) ---
//
// Some legacy / unsupported token types surface when importing files written
// for Tokens Studio or W3C DTCG. The importer skips them or migrates them to
// the closest current type, and reports back so the UI can surface what was
// dropped or changed. See `flattenDTCG` / `deserializeIntoVariableStore`.

export interface ImportSkippedEntry {
  /** Dotted token path inside the source set. */
  path: string;
  /** The original `$type` string from the source file. */
  type: string;
  /** Human-readable reason — surfaced verbatim in the import dialog. */
  reason: string;
}

export interface ImportMigratedEntry {
  path: string;
  /** Original `$type` from the source file. */
  fromType: string;
  /** What we converted it to — always a currently-supported VariableType. */
  toType: VariableType;
  /** Optional human-readable note (e.g. which composition fields matched). */
  note?: string;
}

export interface ImportReport {
  skipped: ImportSkippedEntry[];
  migrated: ImportMigratedEntry[];
}

// --- Serialized format (for workspace persistence) ---

export interface SerializedVariableStore {
  sets: Record<string, { name: string; variables: object }>;  // setId → { name, variables: DTCG JSON }
  modes: Record<string, VariableMode>;
  collections: Record<string, VariableCollection>;
  activeModes: Record<string, string>;  // collectionId → modeId
  /** Tokens Studio-style metadata carried through export/import. */
  metadata?: {
    /** Base font size (px) for rem-unit resolution. Defaults to 16. */
    baseFontSize?: number;
  };
}
