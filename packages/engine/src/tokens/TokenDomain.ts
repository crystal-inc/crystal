import { deepFreeze } from '@repo/shared';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import { isEmptyTokenSource } from './source/authoredSourceSchema';
import {
  isValidTokenValue,
  tokenValueSourceExpectations,
  type TokenRegistryDefinition,
} from './registryCompiler';
import { resolveTokenValue } from './resolution';
import type { Token } from './types';
import { findReferences } from './source/references';
import { subsumesTokenType } from './typeCompatibility';
import { TOKEN_PROPERTY_CONTRACTS } from './propertyContracts';
import type {
  PreparedToken,
  PropertyTokenContract,
  TokenDomain,
  TokenDraft,
  TokenInput,
  TokenPropertyTarget,
  TokenPreparationContext,
  TokenResult,
  TokenType,
  TokenTypeSummary,
  TokenValue,
  TokenValueFor,
} from './registryTypes';

function cloneValue<Type extends TokenType>(
  value: TokenValueFor<Type>,
): TokenValueFor<Type> {
  return structuredClone(value);
}

function invalidSource<Type extends TokenType>(
  type: Type,
): TokenResult<PreparedToken<Type>> {
  return {
    ok: false,
    error: {
      code: 'invalid-source',
      type,
      message: `Invalid authored value for Token type '${type}'`,
    },
  };
}

function referencesAreValid(
  value: TokenValue,
  definition: TokenRegistryDefinition,
  values: ReadonlyMap<string, TokenValue> | undefined,
  visiting = new Set<string>(),
  validated = new Set<string>(),
): boolean {
  for (const [
    authoredSource,
    expectedType,
    property,
  ] of tokenValueSourceExpectations(definition, value)) {
    for (const referencedPath of findReferences(authoredSource)) {
      const referencedValue = values?.get(referencedPath);
      const referencedDefinition = referencedValue
        ? COMPILED_TOKEN_REGISTRY.byType.get(referencedValue.type)
        : undefined;
      const compatibleType =
        referencedValue !== undefined &&
        (property !== undefined
          ? (COMPILED_TOKEN_REGISTRY.byProperty.get(property) ?? []).includes(
              referencedValue.type,
            )
          : referencedValue.type === expectedType ||
            subsumesTokenType(expectedType, referencedValue.type));
      if (
        !referencedValue ||
        !referencedDefinition ||
        !compatibleType ||
        !isValidTokenValue(
          referencedDefinition,
          referencedValue,
          COMPILED_TOKEN_REGISTRY.byType,
        ) ||
        visiting.has(referencedPath)
      ) {
        return false;
      }
      if (validated.has(referencedPath)) continue;
      visiting.add(referencedPath);
      const nestedReferencesAreValid = referencesAreValid(
        referencedValue,
        referencedDefinition,
        values,
        visiting,
        validated,
      );
      visiting.delete(referencedPath);
      if (!nestedReferencesAreValid) return false;
      validated.add(referencedPath);
    }
  }
  return true;
}

const summaries: readonly TokenTypeSummary[] = Object.freeze(
  COMPILED_TOKEN_REGISTRY.definitions.map(
    ({ defaultValue: _defaultValue, ...summary }) =>
      deepFreeze(summary as TokenTypeSummary),
  ),
);

function createTokenDraft<Type extends TokenType>(
  type: Type,
): TokenDraft<Type> {
  const definition = COMPILED_TOKEN_REGISTRY.byType.get(type);
  if (!definition) {
    return { type, value: null, complete: false };
  }
  const defaultValue = definition.defaultValue as
    | TokenValueFor<Type>
    | undefined;
  if (!defaultValue) return { type, value: null, complete: false };
  return { type, value: cloneValue(defaultValue), complete: true };
}

function prepareToken<Type extends TokenType>(
  input: TokenInput<Type>,
  context: TokenPreparationContext,
): TokenResult<PreparedToken<Type>> {
  if (input.value === null) {
    return {
      ok: false,
      error: {
        code: 'incomplete-draft',
        type: input.type,
        message: `Token type '${input.type}' requires a value`,
      },
    };
  }
  const definition = COMPILED_TOKEN_REGISTRY.byType.get(input.type);
  if (
    !definition ||
    !isValidTokenValue(
      definition,
      input.value as TokenValue,
      COMPILED_TOKEN_REGISTRY.byType,
    )
  ) {
    return invalidSource(input.type);
  }
  const resolutionContext = new Map<string, Token>();
  for (const [path, value] of context.values ?? []) {
    resolutionContext.set(path, {
      name: path,
      path,
      type: value.type,
      value,
    });
  }
  if (!referencesAreValid(input.value, definition, context.values)) {
    return invalidSource(input.type);
  }
  const isEmptyStringValue =
    'source' in input.value &&
    typeof input.value.source === 'string' &&
    isEmptyTokenSource(input.type, input.value.source);
  if (
    !isEmptyStringValue &&
    resolveTokenValue(input.value, input.type, resolutionContext).kind !==
      'Resolved'
  ) {
    return invalidSource(input.type);
  }
  return {
    ok: true,
    value: { type: input.type, value: cloneValue(input.value) },
  };
}

/**
 * The Token contract of one Property.
 *
 * `types` is empty when the Property has an executable source policy but no
 * Token type applies to it — currently `text.content`, after the free-form
 * `string` Token left the model. That is not the same as "not a Property": a
 * literal is still authorable there, and only a `{reference}` has nothing to
 * point at. Returning `null` would take the literal away with the Token.
 */
function tokenContractForProperty(
  target: TokenPropertyTarget,
): PropertyTokenContract | null {
  const definition = TOKEN_PROPERTY_CONTRACTS[target];
  if (!definition) return null;
  return {
    property: target,
    types: COMPILED_TOKEN_REGISTRY.byProperty.get(target) ?? [],
    ...definition,
  };
}

export const TOKEN_DOMAIN: TokenDomain = {
  types: summaries,
  create: createTokenDraft,
  prepare: prepareToken,
  forProperty: tokenContractForProperty,
};
