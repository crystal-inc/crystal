import type {
  AnyVariableValue,
  BoxShadowPart,
  CompositeVariableType,
  PrimitiveVariableType,
  TokenSetStatus,
  VariableType,
} from '../variables/types';
import type {
  AtomicPropertySourceDefinition,
  CompositePropertySourceDefinition,
  NumericPropertySourceDefinition,
  TOKEN_PROPERTY_CONTRACTS,
  TokenResolvedKind,
} from './propertyContracts';

/**
 * Canonical Token vocabulary introduced during the CRY-94 expand phase.
 *
 * The value representation deliberately reuses the current engine value model;
 * it does not add a persistence adapter or a second wire format. The CRY-55
 * contract/persistence migration slice owns removal of the legacy Variable
 * names after callers have moved to this facade.
 * Removal contract: CRY-105 deletes this expand bridge before canonical Token
 * records are persisted.
 */
export type TokenType = VariableType;
export type AtomicTokenType = PrimitiveVariableType;
export type CompositeTokenType = CompositeVariableType;
export type TokenValue = AnyVariableValue;
export type TokenValueFor<Type extends TokenType> = Extract<
  TokenValue,
  { type: Type }
>;
export type TokenBoxShadowPart = BoxShadowPart;
export type { TokenSetStatus };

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
