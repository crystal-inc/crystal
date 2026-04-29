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

// Union of all possible RESOLVED values (output of resolution)
export type ResolvedValue =
  | RGBA | number | boolean | string | string[]
  | ResolvedTypographyValue | ResolvedBoxShadowValue | ResolvedBoxShadowValue[]
  | ResolvedBorderValue;

// --- Token model (source-as-string AST) ---

/**
 * Color space for color modifiers. `srgb`/`hsl`/`lch` map to culori
 * native modes; `p3` round-trips through culori's `p3` mode for mix.
 *
 * NOTE: lighten/darken always use OKLCH internally (perceptually uniform —
 * produces better-looking results across the board) and ignore `space`.
 * Only `mix` honours the requested space via culori.interpolate.
 */
export type ColorSpace = 'srgb' | 'hsl' | 'lch' | 'p3';

/**
 * A post-processing modifier applied to a base color token to produce a
 * derived color. Matches the DTCG `$extensions.studio.tokens.modify`
 * convention on export.
 *
 * `value` is itself a source string so modifiers can reference other
 * variables (e.g. a "hover" alpha variable: `{opacity.hover}`).
 * `color` (for `mix`) is a source string for the mix color.
 */
export type ColorModifier =
  | { type: 'lighten'; value: string; space: ColorSpace }
  | { type: 'darken';  value: string; space: ColorSpace }
  | { type: 'alpha';   value: string; space: ColorSpace }
  | { type: 'mix';     value: string; space: ColorSpace; color: string };

export type ModifiableType = 'color';

export type ModifierFor<T extends ModifiableType> =
  T extends 'color' ? ColorModifier : never;

export type PrimitiveVariableType = Exclude<VariableType, CompositeVariableType>;

export type PrimitiveVariableValue<T extends PrimitiveVariableType> =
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

export type CompositeVariableValue<T extends CompositeVariableType> = {
  type: T;
} & (
  | { source: string; parts?: never }
  | { parts: PartsFor<T>; source?: never }
);

export type AnyVariableValue =
  | PrimitiveVariableValue<'color'>
  | PrimitiveVariableValue<'dimension'>
  | PrimitiveVariableValue<'sizing'>
  | PrimitiveVariableValue<'spacing'>
  | PrimitiveVariableValue<'borderRadius'>
  | PrimitiveVariableValue<'borderWidth'>
  | PrimitiveVariableValue<'fontSize'>
  | PrimitiveVariableValue<'lineHeight'>
  | PrimitiveVariableValue<'letterSpacing'>
  | PrimitiveVariableValue<'paragraphSpacing'>
  | PrimitiveVariableValue<'paragraphIndent'>
  | PrimitiveVariableValue<'fontFamily'>
  | PrimitiveVariableValue<'fontWeight'>
  | PrimitiveVariableValue<'textCase'>
  | PrimitiveVariableValue<'textDecoration'>
  | PrimitiveVariableValue<'opacity'>
  | PrimitiveVariableValue<'number'>
  | PrimitiveVariableValue<'boolean'>
  | PrimitiveVariableValue<'string'>
  | PrimitiveVariableValue<'asset'>
  | PrimitiveVariableValue<'other'>
  | CompositeVariableValue<'typography'>
  | CompositeVariableValue<'border'>
  | CompositeVariableValue<'boxShadow'>;

// --- Variable ---

export interface Variable {
  name: string;
  value: AnyVariableValue;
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

/** Default AnyVariableValue for each variable type. */
export function getDefaultVariableValue(type: VariableType): AnyVariableValue {
  switch (type) {
    case 'color':
      return { type: 'color', source: '#000000ff' };
    case 'dimension':
    case 'sizing':
    case 'spacing':
    case 'borderRadius':
    case 'borderWidth':
    case 'fontSize':
    case 'lineHeight':
    case 'letterSpacing':
    case 'paragraphSpacing':
    case 'paragraphIndent':
    case 'opacity':
    case 'number':
      return { type, source: '0' };
    case 'boolean':
      return { type: 'boolean', source: 'false' };
    case 'string':
    case 'fontFamily':
    case 'asset':
    case 'other':
      return { type, source: '' };
    case 'fontWeight':
      return { type: 'fontWeight', source: '400' };
    case 'textCase':
      return { type: 'textCase', source: 'none' };
    case 'textDecoration':
      return { type: 'textDecoration', source: 'none' };
    case 'typography':
      return {
        type: 'typography',
        parts: { fontFamily: 'Inter', fontSize: '16', fontWeight: '400', lineHeight: '24', letterSpacing: '0' },
      };
    case 'boxShadow':
      return {
        type: 'boxShadow',
        parts: { type: 'dropShadow', color: '#00000040', x: '0', y: '4', blur: '8', spread: '0' },
      };
    case 'border':
      return {
        type: 'border',
        parts: { color: '#000000ff', width: '1', style: 'solid' },
      };
    default:
      // Defensive fallback — legacy workspaces may have stored variables
      // with a type field no longer carried. Return a benign empty string token.
      return { type: 'string', source: '' } as AnyVariableValue;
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

// --- Import report (DTCG import) ---
//
// Some legacy / unsupported token types surface when importing DTCG files.
// The importer skips them or migrates them to the closest current type, and
// reports back so the UI can surface what was dropped or changed.
// See `flattenDTCG` / `deserializeIntoVariableStore`.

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
  /** DTCG metadata carried through export/import. */
  metadata?: {
    /** Base font size (px) for rem-unit resolution. Defaults to 16. */
    baseFontSize?: number;
  };
}
