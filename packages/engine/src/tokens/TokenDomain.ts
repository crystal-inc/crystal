import { deepFreeze } from '@repo/shared';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import {
  isEmptyTokenSource,
  isValidTokenValue,
  tokenValueSourceExpectations,
  type TokenRegistryDefinition,
} from './registryCompiler';
import { resolveVariableValue } from '../variables/resolution';
import type { Variable } from '../variables/types';
import { findReferences } from '../variables/source/references';
import { isGeneralAncestorOf } from '../variables/typeHierarchy';
import { TOKEN_PROPERTY_CONTRACTS } from './propertyContracts';
import type {
  PreparedToken,
  PropertyTokenContract,
  TokenDomain,
  TokenDraft,
  TokenInput,
  TokenPropertyTarget,
  TokenResolutionContext,
  TokenResult,
  TokenType,
  TokenTypeSummary,
  TokenValue,
  TokenValueFor,
} from './types';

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
  for (const [authoredSource, expectedType] of tokenValueSourceExpectations(
    definition,
    value,
  )) {
    for (const referencedPath of findReferences(authoredSource)) {
      const referencedValue = values?.get(referencedPath);
      const referencedDefinition = referencedValue
        ? COMPILED_TOKEN_REGISTRY.byType.get(referencedValue.type)
        : undefined;
      const compatibleType =
        referencedValue !== undefined &&
        (referencedValue.type === expectedType ||
          isGeneralAncestorOf(expectedType, referencedValue.type));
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
  context: TokenResolutionContext,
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
  const resolutionContext = new Map<string, Variable>();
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
    resolveVariableValue(input.value, input.type, resolutionContext).kind !==
      'Resolved'
  ) {
    return invalidSource(input.type);
  }
  return {
    ok: true,
    value: { type: input.type, value: cloneValue(input.value) },
  };
}

function tokenContractForProperty(
  target: TokenPropertyTarget,
): PropertyTokenContract | null {
  const types = COMPILED_TOKEN_REGISTRY.byProperty.get(target);
  const definition = TOKEN_PROPERTY_CONTRACTS[target];
  return types ? { property: target, types, ...definition } : null;
}

export const TOKEN_DOMAIN: TokenDomain = {
  types: summaries,
  create: createTokenDraft,
  prepare: prepareToken,
  forProperty: tokenContractForProperty,
};
