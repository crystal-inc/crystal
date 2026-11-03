import type {
  AtomicTokenType,
  CompositeTokenType,
  TokenSetStatus,
  TokenType,
  TokenValue,
} from './types';
import type {
  AtomicPropertySourceDefinition,
  CompositePropertySourceDefinition,
  NumericPropertySourceDefinition,
  TOKEN_PROPERTY_CONTRACTS,
  TokenResolvedKind,
} from './propertyContracts';

/**
 * Registry-facing shapes. The Token type union and value model live with the
 * store in `./types.ts`; this module declares only what the registry
 * itself adds — authoring schemas, value schemas, drafts and results.
 */
export type TokenValueFor<Type extends TokenType> = Extract<
  TokenValue,
  { type: Type }
>;
export type {
  AtomicTokenType,
  CompositeTokenType,
  TokenSetStatus,
  TokenType,
  TokenValue,
};

export type TokenPropertyTarget = keyof typeof TOKEN_PROPERTY_CONTRACTS;
export type { TokenResolvedKind };

export type TokenAuthoringFunction =
  | 'reference'
  | 'arithmetic'
  | 'color-modifier';
export type TokenAuthoringUnit = 'unitless' | 'px' | 'rem' | 'em' | '%';

export type TokenAuthoringSchema =
  | {
      readonly kind: 'color';
      readonly functions: readonly TokenAuthoringFunction[];
    }
  | {
      readonly kind: 'number-source';
      readonly units: readonly TokenAuthoringUnit[];
      readonly functions: readonly TokenAuthoringFunction[];
    }
  | {
      readonly kind: 'text';
      readonly functions: readonly TokenAuthoringFunction[];
    }
  | {
      readonly kind: 'select';
      readonly options: readonly string[];
      readonly functions: readonly TokenAuthoringFunction[];
    }
  | {
      readonly kind: 'fields';
      readonly cardinality: 'one' | 'one-or-many';
      readonly functions: readonly TokenAuthoringFunction[];
    };

export interface TokenAtomicValueSchema {
  readonly kind: 'atomic';
  readonly resolvedKind: Exclude<
    TokenResolvedKind,
    'typography' | 'effect' | 'stroke'
  >;
}

/**
 * One part of a composite Token type.
 *
 * A part is not the same thing as a Token type. When `type` is present the
 * part is authored exactly as a standalone Token of that type would be, and a
 * `{reference}` to such a Token is accepted. When `type` is ABSENT the part is
 * an enumerated KEYWORD that only ever exists inside this composite — Effect's
 * `type`, Stroke's `style` — so it has no registry entry of its
 * own, is authored as a select, and cannot be pointed at a Token. `options` is
 * then required, and the registry compiler rejects a keyword part without it.
 */
export interface TokenCompositeField {
  readonly key: string;
  /** Source policy for a computed part with no separate scene Property leg. */
  readonly sourceProperty?: TokenPropertyTarget;
  readonly type?: TokenType;
  readonly required: boolean;
  readonly options?: readonly string[];
  /** Effect kinds for which this field is applicable. */
  readonly visibleFor?: readonly string[];
}

export interface TokenCompositeValueSchema {
  readonly kind: 'composite';
  readonly resolvedKind: 'typography' | 'effect' | 'stroke';
  readonly cardinality: 'one' | 'one-or-many';
  readonly fields: readonly TokenCompositeField[];
}

export type TokenValueSchema =
  | TokenAtomicValueSchema
  | TokenCompositeValueSchema;

export interface TokenStandardMapping {
  readonly dtcgType: string;
  /** Required when multiple Crystal types intentionally share one standard type. */
  readonly disambiguation?: 'crystal-type';
}

export interface TokenTypeSummary<Type extends TokenType = TokenType> {
  readonly type: Type;
  readonly label: string;
  readonly iconKey: string;
  readonly value: TokenValueSchema;
  readonly authoring: TokenAuthoringSchema;
  readonly appliesTo: readonly TokenPropertyTarget[];
  readonly standard?: TokenStandardMapping;
}

export interface TokenDraft<Type extends TokenType> {
  readonly type: Type;
  readonly value: TokenValueFor<Type> | null;
  readonly complete: boolean;
}

export interface TokenInput<Type extends TokenType> {
  readonly type: Type;
  readonly value: TokenValueFor<Type> | null;
}

export interface PreparedToken<Type extends TokenType> {
  readonly type: Type;
  readonly value: TokenValueFor<Type>;
}

export interface TokenPreparationContext {
  /** Authored Token values addressable by references during preparation. */
  readonly values?: ReadonlyMap<string, TokenValue>;
}

export interface TokenError {
  readonly code: 'incomplete-draft' | 'invalid-source';
  readonly type: TokenType;
  readonly message: string;
}

export type TokenResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: TokenError };

export interface PropertyTokenContract {
  readonly property: TokenPropertyTarget;
  readonly types: readonly TokenType[];
  readonly source?:
    | NumericPropertySourceDefinition
    | AtomicPropertySourceDefinition
    | CompositePropertySourceDefinition;
}

export interface TokenDomain {
  readonly types: readonly TokenTypeSummary[];
  create<Type extends TokenType>(type: Type): TokenDraft<Type>;
  prepare<Type extends TokenType>(
    input: TokenInput<Type>,
    context: TokenPreparationContext,
  ): TokenResult<PreparedToken<Type>>;
  forProperty(target: TokenPropertyTarget): PropertyTokenContract | null;
}
