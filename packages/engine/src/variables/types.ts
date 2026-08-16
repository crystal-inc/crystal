import type { RGBA } from '@repo/paint';

export type TokenId = string & { readonly __tokenId: unique symbol };

export interface TokenStoreOptions {
  /** Narrow deterministic seam; production uses the shared ID generator. */
  readonly tokenIdGenerator?: () => string;
  /** Optional instrumentation for domain-bounded ownership rebuilds. */
  readonly onOwnershipIndexRebuild?: (
    domain: 'sets' | 'modes' | 'collections',
    stats: { readonly tokensVisited: number },
  ) => void;
  /** Per-observer instrumentation proving work is bounded by changed records/buckets. */
  readonly onTokenStoreWork?: (stats: TokenStoreWorkStats) => void;
  /** Effective-read overlay. Canonical writes and identity indexes never read it. */
  readonly previewStore?: import('./preview/VariablePreviewStore').TokenPreviewStore;
}

export interface TokenStoreWorkStats {
  readonly shadowTokensDecoded: number;
  readonly ownershipTokensChanged: number;
  readonly pathBucketsVisited: number;
  readonly entityNameBucketsVisited: number;
  readonly conflictBucketsVisited: number;
  readonly flatTokensVisited: number;
}

// --- Token type discriminants ---

export type AtomicTokenType =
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

export type CompositeTokenType = 'typography' | 'boxShadow' | 'border';

export type TokenType = AtomicTokenType | CompositeTokenType;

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
  // `letterSpacing` token (or a literal/expression typed in the panel)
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
 * tokens (e.g. a "hover" alpha token: `{opacity.hover}`).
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

export type PrimitiveTokenValue<T extends AtomicTokenType> = T extends ModifiableType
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

export type PartsFor<T extends CompositeTokenType> = T extends 'typography'
  ? TypographyParts
  : T extends 'border'
    ? BorderParts
    : T extends 'boxShadow'
      ? BoxShadowPart | readonly BoxShadowPart[]
      : never;

export type CompositeTokenValue<T extends CompositeTokenType> = {
  readonly type: T;
} & (
  | { readonly source: string; readonly parts?: never }
  | { readonly parts: PartsFor<T>; readonly source?: never }
);

export type TokenValue =
  | PrimitiveTokenValue<'color'>
  | PrimitiveTokenValue<'dimension'>
  | PrimitiveTokenValue<'sizing'>
  | PrimitiveTokenValue<'spacing'>
  | PrimitiveTokenValue<'borderRadius'>
  | PrimitiveTokenValue<'borderWidth'>
  | PrimitiveTokenValue<'fontSize'>
  | PrimitiveTokenValue<'lineHeight'>
  | PrimitiveTokenValue<'letterSpacing'>
  | PrimitiveTokenValue<'paragraphSpacing'>
  | PrimitiveTokenValue<'paragraphIndent'>
  | PrimitiveTokenValue<'fontFamily'>
  | PrimitiveTokenValue<'fontWeight'>
  | PrimitiveTokenValue<'textCase'>
  | PrimitiveTokenValue<'textDecoration'>
  | PrimitiveTokenValue<'opacity'>
  | PrimitiveTokenValue<'number'>
  | PrimitiveTokenValue<'boolean'>
  | PrimitiveTokenValue<'string'>
  | PrimitiveTokenValue<'asset'>
  | PrimitiveTokenValue<'other'>
  | CompositeTokenValue<'typography'>
  | CompositeTokenValue<'border'>
  | CompositeTokenValue<'boxShadow'>;

// --- Token ---

export interface Token {
  /** Stable identity when materialized from the canonical store. */
  readonly id?: TokenId;
  /** Containing set when materialized from the canonical store. */
  readonly setId?: string;
  /** Full user-facing path; canonical records persist this independently of the map key. */
  readonly path?: string;
  readonly name: string;
  readonly value: TokenValue;
  readonly type: TokenType;
  readonly description?: string;
}

/** Canonical input accepted by a token-record write. */
export type TokenWriteRecord = Token & { readonly path: string };

// --- Token Set ---

/** Authoring/import boundary before records enter the canonical ID-keyed store. */
export interface TokenSet {
  readonly id: string;
  readonly name: string;
  readonly tokens: Readonly<Record<string, Token>>;
}

/** Exact public shape guaranteed by canonical shadow preparation. */
export type MaterializedToken = Token & {
  readonly id: TokenId;
  readonly setId: string;
  readonly path: string;
};

export interface MaterializedTokenSet {
  readonly id: string;
  readonly name: string;
  readonly tokens: ReadonlyMap<TokenId, MaterializedToken>;
}

export interface TokenLocation {
  readonly setId: string;
  readonly path: string;
}

export type TokenLocationResult =
  | {
      readonly kind: 'Missing';
      readonly tokenId: TokenId;
    }
  | {
      readonly kind: 'Found';
      readonly tokenId: TokenId;
      readonly location: TokenLocation;
    }
  | {
      readonly kind: 'TokenLocationConflict';
      readonly tokenId: TokenId;
      readonly locations: readonly TokenLocation[];
    };

export type TokenPathResult =
  | {
      readonly kind: 'Missing';
      readonly setId: string;
      readonly path: string;
    }
  | {
      readonly kind: 'Found';
      readonly setId: string;
      readonly path: string;
      readonly tokenId: TokenId;
    }
  | {
      readonly kind: 'TokenNameConflict';
      readonly setId: string;
      readonly path: string;
      readonly conflictingIds: readonly TokenId[];
    };

export interface TokenNameConflictFailure {
  readonly ok: false;
  readonly reason: 'TokenNameConflict';
  readonly conflictingIds: readonly TokenId[];
}

export type TokenWriteFailure =
  | TokenNameConflictFailure
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'TokenLocationConflict' | 'StaleSource' | 'DestinationMissing';
    };

export type TokenWriteResult = { readonly ok: true } | TokenWriteFailure;

export type TokenRemoveResult = TokenLocationResult;

export type TokenRenameFailure =
  | TokenNameConflictFailure
  | Extract<TokenWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason: 'Missing' | 'TokenLocationConflict' | 'StaleSource';
    };

export type TokenRenameResult = { readonly ok: true } | TokenRenameFailure;

export interface TokenMoveInput {
  readonly tokenId: TokenId;
  readonly expectedSource: TokenLocation;
  readonly destination: TokenLocation;
}

export type TokenMoveFailure =
  | TokenNameConflictFailure
  | Extract<TokenWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'TokenLocationConflict'
        | 'StaleSource'
        | 'DestinationMissing';
    };

export type TokenMoveResult =
  | { readonly ok: true; readonly location: TokenLocation }
  | TokenMoveFailure;

export interface TokenBatchRenameMove {
  readonly tokenId: TokenId;
  readonly expectedPath: string;
  readonly newPath: string;
}

export interface TokenBatchDuplicateInput {
  readonly tokenId: TokenId;
  readonly destination: TokenLocation;
}

export type TokenDuplicateInput = TokenBatchDuplicateInput;

export type TokenDuplicateFailure =
  | TokenNameConflictFailure
  | Extract<TokenWriteFailure, { readonly reason: 'InvalidName' }>
  | {
      readonly ok: false;
      readonly reason: 'Missing' | 'TokenLocationConflict' | 'DestinationMissing';
    };

export type TokenDuplicateResult =
  | { readonly ok: true; readonly tokenId: TokenId }
  | TokenDuplicateFailure;

export interface TokenBatchRemoveInput {
  readonly tokenId: TokenId;
  readonly expectedLocation: TokenLocation;
}

export type TokenBatchRemoveFailure = {
  readonly ok: false;
  readonly reason: 'Missing' | 'TokenLocationConflict' | 'StaleSource' | 'DuplicateToken';
};

export type TokenBatchRemoveResult =
  | { readonly ok: true; readonly removed: readonly TokenBatchRemoveInput[] }
  | TokenBatchRemoveFailure;

export type TokenBatchRenameFailure =
  | TokenNameConflictFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'TokenLocationConflict'
        | 'StaleSource'
        | 'DestinationMissing'
        | 'DuplicateToken';
    }
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    };

export type TokenBatchRenameResult = { readonly ok: true } | TokenBatchRenameFailure;

export type TokenBatchDuplicateFailure =
  | TokenNameConflictFailure
  | {
      readonly ok: false;
      readonly reason:
        | 'Missing'
        | 'TokenLocationConflict'
        | 'DestinationMissing'
        | 'DuplicateToken';
    }
  | {
      readonly ok: false;
      readonly reason: 'InvalidName';
      readonly validationError: string;
    };

export type TokenBatchDuplicateResult =
  | {
      readonly ok: true;
      readonly duplicates: readonly {
        readonly sourceTokenId: TokenId;
        readonly tokenId: TokenId;
        readonly location: TokenLocation;
      }[];
    }
  | TokenBatchDuplicateFailure;

export type TokenBatchApplyInvariantFailure =
  | {
      readonly stage: 'TokenWrite';
      readonly setId: string;
      readonly tokenId: TokenId;
      readonly failure: TokenWriteFailure;
    }
  | {
      readonly stage: 'TokenRename';
      readonly setId: string;
      readonly failure: TokenBatchRenameFailure;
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

export class TokenBatchApplyInvariantError extends Error {
  readonly code = 'TokenBatchApplyInvariantFailed' as const;
  readonly failure: TokenBatchApplyInvariantFailure;

  constructor(failure: TokenBatchApplyInvariantFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Prepared token batch changed during ${failure.stage}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenBatchApplyInvariantError';
    this.failure = frozenFailure;
  }
}

export type TokenConsumerApplyInvariantFailure =
  | {
      readonly stage: 'TokenWrite';
      readonly setId: string;
      readonly tokenId: TokenId;
      readonly failure: TokenWriteFailure;
    }
  | {
      readonly stage: 'TokenRename';
      readonly tokenId: TokenId;
      readonly oldPath: string;
      readonly newPath: string;
      readonly failure: TokenRenameFailure;
    }
  | {
      readonly stage: 'NodeWrite';
      readonly pageId: string;
      readonly nodeId: string;
      readonly reason: 'PageMissing';
    };

export class TokenConsumerApplyInvariantError extends Error {
  readonly code = 'TokenConsumerApplyInvariantFailed' as const;
  readonly failure: TokenConsumerApplyInvariantFailure;

  constructor(failure: TokenConsumerApplyInvariantFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Prepared token consumer rename changed during ${failure.stage}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenConsumerApplyInvariantError';
    this.failure = frozenFailure;
  }
}

export interface TokenSetPreparationFailure {
  readonly reason: 'TokenPathMissing' | 'IdentityAlreadyLive' | 'PreparedImportTokenInvalid';
  readonly setId: string;
  readonly tokenId: string;
}

export class TokenSetPreparationError extends Error {
  readonly code = 'TokenSetPreparationFailed' as const;
  readonly failure: TokenSetPreparationFailure;

  constructor(failure: TokenSetPreparationFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Token set preparation failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenSetPreparationError';
    this.failure = frozenFailure;
  }
}

export class TokenBatchRemoveError extends Error {
  readonly code = 'TokenBatchRemoveFailed' as const;
  readonly failure: TokenBatchRemoveFailure;

  constructor(failure: TokenBatchRemoveFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Token batch remove failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenBatchRemoveError';
    this.failure = frozenFailure;
  }
}

export class TokenBatchRenameError extends Error {
  readonly code = 'TokenBatchRenameFailed' as const;
  readonly failure: TokenBatchRenameFailure;

  constructor(failure: TokenBatchRenameFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Token batch rename failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenBatchRenameError';
    this.failure = frozenFailure;
  }
}

export class TokenBatchDuplicateError extends Error {
  readonly code = 'TokenBatchDuplicateFailed' as const;
  readonly failure: TokenBatchDuplicateFailure;

  constructor(failure: TokenBatchDuplicateFailure) {
    const frozenFailure = freezeErrorPayload(failure);
    super(`Token batch duplicate failed: ${failure.reason}`, {
      cause: frozenFailure,
    });
    this.name = 'TokenBatchDuplicateError';
    this.failure = frozenFailure;
  }
}

export type TokenIdentityPolicy = 'preserve' | 'remap';

// --- Modes ---

export interface ThemeSetConfig {
  readonly setId: string;
  readonly status: TokenSetStatus;
}

export type ThemeId = string;
export type ThemeGroupId = string;

export interface Theme {
  readonly id: ThemeId;
  readonly name: string;
  /**
   * The Theme Group that owns this Theme, BY ID. A Theme belongs to exactly
   * one Group, and this is where that fact lives — the Group's `themeIds` is
   * its ordered membership list, checked against this rather than deriving it.
   */
  readonly groupId: ThemeGroupId;
  readonly sets: readonly ThemeSetConfig[];
}

export interface ThemeGroup {
  readonly id: ThemeGroupId;
  readonly name: string;
  /** Ordered membership. Each listed Theme must name this Group as its owner. */
  readonly themeIds: readonly ThemeId[];
}

// --- Set status ---

/**
 * A Token Set's participation in resolution. `reference-only` means the Set's
 * Tokens can be referenced by other Tokens but are not offered to Properties.
 * One vocabulary — the persisted spelling and the runtime spelling are the
 * same string, so no encode/decode pair sits between them.
 */
export type TokenSetStatus = 'enabled' | 'reference-only' | 'disabled';

// --- Runtime helpers (moved to helpers.ts) ---
export {
  getDefaultTokenValue,
  COMPOSITE_TOKEN_TYPES,
  isCompositeType,
  DIMENSION_SUBTYPES,
  isDimensionSubtype,
  type DimensionSubtype,
} from './helpers';

/** Fully validated graph passed to the store's non-branching import apply lane. */
export interface TokenImportPlan {
  readonly sets: readonly TokenSet[];
  readonly modes: readonly Theme[];
  readonly collections: readonly ThemeGroup[];
  readonly activeModes: ReadonlyMap<string, string>;
  readonly setStatuses: ReadonlyMap<string, TokenSetStatus>;
  readonly baseFontSize: number;
}
