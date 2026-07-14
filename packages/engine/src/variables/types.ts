import type { RGBA } from '@repo/paint';

export type VariableId = string & { readonly __variableId: unique symbol };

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
  // KNOWN GAP(typography-tagged-units, COMPOSITE ONLY): `lineHeight` +
  // `letterSpacing` ship as plain `number` on this composite-resolution
  // output, but the text-mark schema stores them as tagged unions
  // (`LineHeightValue = { unit: 'auto' } | { unit: 'px', value } |
  // { unit: 'percent', value }`, same for `LetterSpacingValue`).
  //
  // ATOMIC sources are now FAITHFUL: a directly-bound `lineHeight`/
  // `letterSpacing` variable (or a literal/expression typed in the panel)
  // resolves via `resolveAndWriteSource` → `resolveTokenSource`, which keeps
  // the unit, so bound `'120%'` lands as `{ unit: 'percent', value: 120 }`.
  //
  // The drift remains only for a `lineHeight`/`letterSpacing` PART of a
  // typography COMPOSITE: that part still flows through this
  // `ResolvedTypographyValue` (plain `number`) and the
  // `resolveFromContext → resolvedValueToParsedLiteral` roundtrip, which runs
  // `narrowDimension` (collapsing `'120%'` → `1.2`) then hardcodes
  // `unit: 'px'` — so a composite typography `lineHeight: '120%'` still lands
  // `{ unit: 'px', value: 1.2 }`. Closing it needs the composite resolution
  // to carry tagged unions for these two fields (cascades through
  // `ResolvedValue` + `resolvedValueToParsedLiteral`), or a dedicated
  // unit-preserving composite-part path.
  lineHeight: number;
  letterSpacing: number;
  paragraphSpacing?: number;
  // Aligned with the text-mark schema (`packages/engine/src/nodes/text/schema.ts`).
  // The engine vocabulary is the source of truth: terse, covers `small-caps`
  // and `underline-strike` which CSS-style values can't cleanly express, and
  // matches the renderer's `applyTextCase` / TextShape painter switch
  // statements. DTCG round-tripping treats these as opaque strings — no
  // translation needed at the serialization boundary.
  textCase?: 'none' | 'upper' | 'lower' | 'title' | 'small-caps';
  textDecoration?: 'none' | 'underline' | 'strike' | 'underline-strike';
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
 * derived color. Serialised under the DTCG `$extensions[KEY].modify`
 * convention — see `COLOR_MODIFY_EXTENSION_KEY` for the current wire-format
 * key.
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
  /** Stable identity when materialized from the canonical store. */
  id?: VariableId;
  /** Containing set when materialized from the canonical store. */
  setId?: string;
  /** Full user-facing path; canonical records persist this independently of the map key. */
  path?: string;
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

export interface VariableLocation {
  readonly setId: string;
  readonly path: string;
}

export type VariableLocationResult =
  | {
      readonly kind: 'Missing';
      readonly variableId: VariableId;
    }
  | {
      readonly kind: 'Found';
      readonly variableId: VariableId;
      readonly location: VariableLocation;
    }
  | {
      readonly kind: 'VariableLocationConflict';
      readonly variableId: VariableId;
      readonly locations: readonly VariableLocation[];
    };

export type VariablePathResult =
  | {
      readonly kind: 'Missing';
      readonly setId: string;
      readonly path: string;
    }
  | {
      readonly kind: 'Found';
      readonly setId: string;
      readonly path: string;
      readonly variableId: VariableId;
    }
  | {
      readonly kind: 'VariablePathConflict';
      readonly setId: string;
      readonly path: string;
      readonly variableIds: readonly VariableId[];
    };

export interface VariablePathConflictFailure {
  readonly ok: false;
  readonly reason: 'VariablePathConflict';
  readonly conflictingIds: readonly VariableId[];
}

export interface VariableBatchRenameMove {
  readonly variableId: VariableId;
  readonly expectedPath: string;
  readonly newPath: string;
}

export type VariableBatchRenameFailure =
  | VariablePathConflictFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'VariableLocationConflict'
        | 'StaleSource'
        | 'DestinationMissing'
        | 'DuplicateVariable';
    };

export class VariableBatchRenameError extends Error {
  readonly code = 'VariableBatchRenameFailed' as const;
  readonly failure: VariableBatchRenameFailure;

  constructor(failure: VariableBatchRenameFailure) {
    super(`Variable batch rename failed: ${failure.reason}`);
    this.name = 'VariableBatchRenameError';
    this.failure = failure;
  }
}

export type VariableIdentityPolicy = 'preserve' | 'remap';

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

// --- Runtime helpers (moved to helpers.ts) ---
export {
  getDefaultVariableValue,
  COMPOSITE_VARIABLE_TYPES, isCompositeType,
  DIMENSION_SUBTYPES, isDimensionSubtype, type DimensionSubtype,
} from './helpers';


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
