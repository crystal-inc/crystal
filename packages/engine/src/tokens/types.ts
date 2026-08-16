import type {
  AtomicTokenType,
  BoxShadowPart,
  CompositeTokenType,
  TokenSetStatus,
  TokenType,
  TokenValue,
} from '../variables/types';
import type {
  AtomicPropertySourceDefinition,
  CompositePropertySourceDefinition,
  NumericPropertySourceDefinition,
  TOKEN_PROPERTY_CONTRACTS,
  TokenResolvedKind,
} from './propertyContracts';

/**
 * Registry-facing shapes. The Token type union and value model live with the
 * store in `variables/types.ts`; this module declares only what the registry
 * itself adds — authoring schemas, value schemas, drafts and results.
 */
export type TokenValueFor<Type extends TokenType> = Extract<
  TokenValue,
  { type: Type }
>;
export type TokenBoxShadowPart = BoxShadowPart;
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
      readonly kind: 'toggle';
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
    'typography' | 'boxShadow' | 'border'
  >;
}

export interface TokenCompositeField {
  readonly key: string;
  readonly type: TokenType;
  readonly required: boolean;
  readonly options?: readonly string[];
}

export interface TokenCompositeValueSchema {
  readonly kind: 'composite';
  readonly resolvedKind: 'typography' | 'boxShadow' | 'border';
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

export interface TokenResolutionContext {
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
    context: TokenResolutionContext,
  ): TokenResult<PreparedToken<Type>>;
  forProperty(target: TokenPropertyTarget): PropertyTokenContract | null;
}
