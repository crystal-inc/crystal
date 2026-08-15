import type { RGBA } from '@repo/paint';

export type VariableId = string & { readonly __variableId: unique symbol };

export interface VariableStoreOptions {
  /** Narrow deterministic seam; production uses the shared ID generator. */
  readonly variableIdGenerator?: () => string;
  /** Optional instrumentation for domain-bounded ownership rebuilds. */
  readonly onOwnershipIndexRebuild?: (
    domain: 'sets' | 'modes' | 'collections',
    stats: { readonly variablesVisited: number },
  ) => void;
  /** Per-observer instrumentation proving work is bounded by changed records/buckets. */
  readonly onVariableStoreWork?: (stats: VariableStoreWorkStats) => void;
  /** Effective-read overlay. Canonical writes and identity indexes never read it. */
  readonly previewStore?: import('./preview/VariablePreviewStore').VariablePreviewStore;
}

export interface VariableStoreWorkStats {
  readonly shadowVariablesDecoded: number;
  readonly ownershipVariablesChanged: number;
  readonly pathBucketsVisited: number;
  readonly entityNameBucketsVisited: number;
  readonly conflictBucketsVisited: number;
  readonly flatVariablesVisited: number;
}

// --- Variable type discriminants ---

export type AtomicVariableType =
  | 'color'
  | 'number'
  | 'boolean'
  | 'string'
  | 'dimension'
  | 'opacity'
  | 'sizing'
  | 'spacing'
  | 'borderRadius'
  | 'borderWidth'
  | 'fontSize'
  | 'lineHeight'
  | 'letterSpacing'
  | 'paragraphSpacing'
  | 'paragraphIndent'
  | 'fontFamily'
  | 'fontWeight'
  | 'textCase'
  | 'textDecoration'
  | 'asset'
  | 'other';

export type CompositeVariableType = 'typography' | 'boxShadow' | 'border';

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
  | RGBA
  | number
  | boolean
  | string
  | string[]
  | ResolvedTypographyValue
  | ResolvedBoxShadowValue
  | ResolvedBoxShadowValue[]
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
  | { readonly type: 'lighten'; readonly value: string; readonly space: ColorSpace }
  | { readonly type: 'darken'; readonly value: string; readonly space: ColorSpace }
  | { readonly type: 'alpha'; readonly value: string; readonly space: ColorSpace }
  | {
      readonly type: 'mix';
      readonly value: string;
      readonly space: ColorSpace;
      readonly color: string;
    };

export type ModifiableType = 'color';

export type ModifierFor<T extends ModifiableType> = T extends 'color' ? ColorModifier : never;

export type PrimitiveVariableType = Exclude<VariableType, CompositeVariableType>;

export type PrimitiveVariableValue<T extends PrimitiveVariableType> = T extends ModifiableType
  ? { readonly type: T; readonly source: string; readonly modifier?: ModifierFor<T> }
  : { readonly type: T; readonly source: string; readonly modifier?: never };

export type TypographyParts = {
  readonly fontFamily?: string;
  readonly fontSize?: string;
  readonly fontWeight?: string;
  readonly lineHeight?: string;
  readonly letterSpacing?: string;
  readonly paragraphSpacing?: string;
  readonly paragraphIndent?: string;
  readonly textCase?: string;
  readonly textDecoration?: string;
};

export type BorderParts = {
  readonly color?: string;
  readonly width?: string;
  readonly style?: string;
};

export type BoxShadowPart = {
  readonly type: 'innerShadow' | 'dropShadow';
  readonly color: string;
  readonly x: string;
  readonly y: string;
  readonly blur: string;
  readonly spread: string;
  readonly blendMode?: string;
};

export type PartsFor<T extends CompositeVariableType> = T extends 'typography'
  ? TypographyParts
  : T extends 'border'
    ? BorderParts
    : T extends 'boxShadow'
      ? BoxShadowPart | readonly BoxShadowPart[]
      : never;

export type CompositeVariableValue<T extends CompositeVariableType> = {
  readonly type: T;
} & (
  | { readonly source: string; readonly parts?: never }
  | { readonly parts: PartsFor<T>; readonly source?: never }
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
  readonly id?: VariableId;
  /** Containing set when materialized from the canonical store. */
  readonly setId?: string;
  /** Full user-facing path; canonical records persist this independently of the map key. */
  readonly path?: string;
  readonly name: string;
  readonly value: AnyVariableValue;
  readonly type: VariableType;
  readonly description?: string;
  readonly scopes?: readonly VariableScope[];
}

/** Canonical input accepted by a variable-record write. */
export type VariableWriteRecord = Variable & { readonly path: string };

// --- Variable Set ---

/** Authoring/import boundary before records enter the canonical ID-keyed store. */
export interface VariableSet {
  readonly id: string;
  readonly name: string;
  readonly variables: Readonly<Record<string, Variable>>;
}

/** Exact public shape guaranteed by canonical shadow preparation. */
export type MaterializedVariable = Variable & {
  readonly id: VariableId;
  readonly setId: string;
  readonly path: string;
};

export interface MaterializedVariableSet {
  readonly id: string;
  readonly name: string;
  readonly variables: ReadonlyMap<VariableId, MaterializedVariable>;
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
      readonly kind: 'VariableNameConflict';
      readonly setId: string;
      readonly path: string;
      readonly conflictingIds: readonly VariableId[];
    };

export interface VariableNameConflictFailure {
  readonly ok: false;
  readonly reason: 'VariableNameConflict';
  readonly conflictingIds: readonly VariableId[];
}

export type VariableWriteFailure =
  | VariableNameConflictFailure
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'VariableLocationConflict' | 'StaleSource' | 'DestinationMissing';
    };

export type VariableWriteResult = { readonly ok: true } | VariableWriteFailure;

export type VariableRemoveResult = VariableLocationResult;

export type VariableRenameFailure =
  | VariableNameConflictFailure
  | Extract<VariableWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason: 'Missing' | 'VariableLocationConflict' | 'StaleSource';
    };

export type VariableRenameResult = { readonly ok: true } | VariableRenameFailure;

export interface VariableMoveInput {
  readonly variableId: VariableId;
  readonly expectedSource: VariableLocation;
  readonly destination: VariableLocation;
}

export type VariableMoveFailure =
  | VariableNameConflictFailure
  | Extract<VariableWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'VariableLocationConflict'
        | 'StaleSource'
        | 'DestinationMissing';
    };

export type VariableMoveResult =
  | { readonly ok: true; readonly location: VariableLocation }
  | VariableMoveFailure;

export interface VariableBatchRenameMove {
  readonly variableId: VariableId;
  readonly expectedPath: string;
  readonly newPath: string;
}

export interface VariableBatchDuplicateInput {
  readonly variableId: VariableId;
  readonly destination: VariableLocation;
}

export type VariableDuplicateInput = VariableBatchDuplicateInput;

export type VariableDuplicateFailure =
  | VariableNameConflictFailure
  | Extract<VariableWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason: 'Missing' | 'VariableLocationConflict' | 'DestinationMissing';
    };

export type VariableDuplicateResult =
  | { readonly ok: true; readonly variableId: VariableId }
  | VariableDuplicateFailure;

export interface VariableBatchRemoveInput {
  readonly variableId: VariableId;
  readonly expectedLocation: VariableLocation;
}

export type VariableBatchRemoveFailure = {
  readonly ok: false;
  readonly reason: 'Missing' | 'VariableLocationConflict' | 'StaleSource' | 'DuplicateVariable';
};

export type VariableBatchRemoveResult =
  | { readonly ok: true; readonly removed: readonly VariableBatchRemoveInput[] }
  | VariableBatchRemoveFailure;

export type VariableBatchRenameFailure =
  | VariableNameConflictFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'VariableLocationConflict'
        | 'StaleSource'
        | 'DestinationMissing'
        | 'DuplicateVariable';
    }
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    };

export type VariableBatchRenameResult = { readonly ok: true } | VariableBatchRenameFailure;

export type VariableBatchDuplicateFailure =
  | VariableNameConflictFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'VariableLocationConflict'
        | 'DestinationMissing'
        | 'DuplicateVariable';
    }
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    };

export type VariableBatchDuplicateResult =
  | {
      readonly ok: true;
      readonly duplicates: readonly {
        readonly sourceVariableId: VariableId;
        readonly variableId: VariableId;
        readonly location: VariableLocation;
      }[];
    }
  | VariableBatchDuplicateFailure;

export type VariableBatchApplyInvariantFailure =
  | {
      readonly stage: 'VariableWrite';
      readonly setId: string;
      readonly variableId: VariableId;
      readonly failure: VariableWriteFailure;
    }
  | {
      readonly stage: 'VariableRename';
      readonly setId: string;
      readonly failure: VariableBatchRenameFailure;
    };

function freezeErrorPayload<T extends object>(payload: T): T {
  const copy = structuredClone(payload);
  const pending: object[] = [copy];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === 'object') pending.push(child);
    }
    Object.freeze(current);
  }
  return copy;
}

export class VariableBatchApplyInvariantError extends Error {
  readonly code = 'VariableBatchApplyInvariantFailed' as const;
  readonly failure: VariableBatchApplyInvariantFailure;

  constructor(failure: VariableBatchApplyInvariantFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Prepared variable batch changed during ${failure.stage}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableBatchApplyInvariantError';
    this.failure = frozenFailure;
  }
}

export type VariableConsumerApplyInvariantFailure =
  | {
      readonly stage: 'VariableWrite';
      readonly setId: string;
      readonly variableId: VariableId;
      readonly failure: VariableWriteFailure;
    }
  | {
      readonly stage: 'VariableRename';
      readonly variableId: VariableId;
      readonly oldPath: string;
      readonly newPath: string;
      readonly failure: VariableRenameFailure;
    }
  | {
      readonly stage: 'NodeWrite';
      readonly pageId: string;
      readonly nodeId: string;
      readonly reason: 'PageMissing';
    };

export class VariableConsumerApplyInvariantError extends Error {
  readonly code = 'VariableConsumerApplyInvariantFailed' as const;
  readonly failure: VariableConsumerApplyInvariantFailure;

  constructor(failure: VariableConsumerApplyInvariantFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Prepared variable consumer rename changed during ${failure.stage}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableConsumerApplyInvariantError';
    this.failure = frozenFailure;
  }
}

export interface VariableSetPreparationFailure {
  readonly reason: 'VariablePathMissing' | 'IdentityAlreadyLive' | 'PreparedImportVariableInvalid';
  readonly setId: string;
  readonly variableId: string;
}

export class VariableSetPreparationError extends Error {
  readonly code = 'VariableSetPreparationFailed' as const;
  readonly failure: VariableSetPreparationFailure;

  constructor(failure: VariableSetPreparationFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Variable set preparation failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableSetPreparationError';
    this.failure = frozenFailure;
  }
}

export class VariableBatchRemoveError extends Error {
  readonly code = 'VariableBatchRemoveFailed' as const;
  readonly failure: VariableBatchRemoveFailure;

  constructor(failure: VariableBatchRemoveFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Variable batch remove failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableBatchRemoveError';
    this.failure = frozenFailure;
  }
}

export class VariableBatchRenameError extends Error {
  readonly code = 'VariableBatchRenameFailed' as const;
  readonly failure: VariableBatchRenameFailure;

  constructor(failure: VariableBatchRenameFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Variable batch rename failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableBatchRenameError';
    this.failure = frozenFailure;
  }
}

export class VariableBatchDuplicateError extends Error {
  readonly code = 'VariableBatchDuplicateFailed' as const;
  readonly failure: VariableBatchDuplicateFailure;

  constructor(failure: VariableBatchDuplicateFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Variable batch duplicate failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'VariableBatchDuplicateError';
    this.failure = frozenFailure;
  }
}

export type VariableIdentityPolicy = 'preserve' | 'remap';

// --- Modes ---

export interface ModeSetConfig {
  readonly setId: string;
  readonly status: 'enabled' | 'source' | 'disabled';
}

export interface VariableMode {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly selectedSets: readonly ModeSetConfig[];
}

export interface VariableCollection {
  readonly id: string;
  readonly name: string;
  readonly modeIds: readonly string[];
}

// --- Set status ---

export type SetStatus = 'enabled' | 'source' | 'disabled';

/** Canonical public Token Set vocabulary; `source` remains storage-only. */
export type TokenSetStatus = 'enabled' | 'reference-only' | 'disabled';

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
export type StringScope = 'TEXT_CONTENT' | 'FONT_FAMILY' | 'FONT_STYLE';

/** Generic scopes — apply across resolved-types. */
export type GeneralScope = 'ALL_SCOPES' | 'NONE';

/** Every scope string a variable can carry. */
export type VariableScope = DimensionScope | ColorScope | StringScope | GeneralScope;

// --- Runtime helpers (moved to helpers.ts) ---
export {
  getDefaultVariableValue,
  COMPOSITE_VARIABLE_TYPES,
  isCompositeType,
  DIMENSION_SUBTYPES,
  isDimensionSubtype,
  type DimensionSubtype,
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
  readonly kind: 'glaze-variable-store';
  readonly schemaVersion: 1;
  readonly sets: Readonly<
    Record<
      string,
      {
        readonly name: string;
        readonly variables: Readonly<Record<string, MaterializedVariable>>;
      }
    >
  >;
  readonly modes: Readonly<Record<string, VariableMode>>;
  readonly collections: Readonly<Record<string, VariableCollection>>;
  readonly activeModes: Readonly<Record<string, string>>; // collectionId → modeId
  /** Explicit per-set state. */
  readonly setStatuses: Readonly<Record<string, SetStatus>>;
  /** DTCG metadata carried through export/import. */
  readonly metadata?: {
    /** Base font size (px) for rem-unit resolution. Defaults to 16. */
    readonly baseFontSize?: number;
  };
}

/** Standard DTCG projection. IDs are intentionally allocated at this external boundary. */
export interface DtcgVariableStoreInput {
  readonly sets: Readonly<Record<string, { readonly name: string; readonly variables: object }>>;
  readonly modes: Readonly<Record<string, VariableMode>>;
  readonly collections: Readonly<Record<string, VariableCollection>>;
  readonly activeModes: Readonly<Record<string, string>>;
  readonly setStatuses: Readonly<Record<string, SetStatus>>;
  readonly metadata?: {
    readonly baseFontSize?: number;
  };
}

/** Fully validated graph passed to the store's non-branching import apply lane. */
export interface VariableImportPlan {
  readonly sets: readonly VariableSet[];
  readonly modes: readonly VariableMode[];
  readonly collections: readonly VariableCollection[];
  readonly activeModes: ReadonlyMap<string, string>;
  readonly setStatuses: ReadonlyMap<string, SetStatus>;
  readonly baseFontSize: number;
}
