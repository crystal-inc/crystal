import { deepFreeze } from '@repo/shared';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import { isEmptyTokenSource, isValidTokenValue } from './registryCompiler';
import { resolveVariableValue } from '../variables/resolution';
import type { Variable } from '../variables/types';
import { findReferences } from '../variables/source/references';
import { isGeneralAncestorOf } from '../variables/typeHierarchy';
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

const summaries: readonly TokenTypeSummary[] = Object.freeze(
  COMPILED_TOKEN_REGISTRY.definitions.map(
    ({ defaultValue: _defaultValue, ...summary }) =>
      deepFreeze(summary as TokenTypeSummary),
  ),
);

class EngineTokenDomain implements TokenDomain {
  readonly types = summaries;

  create<Type extends TokenType>(type: Type): TokenDraft<Type> {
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

  prepare<Type extends TokenType>(
    input: TokenInput<Type>,
    _context: TokenResolutionContext,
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
    for (const [path, value] of _context.values ?? []) {
      resolutionContext.set(path, {
        name: path,
        path,
        type: value.type,
        value,
      });
    }
    const source =
      'source' in input.value && typeof input.value.source === 'string'
        ? input.value.source
        : null;
    const sourceExpectations: Array<readonly [string, TokenType]> = [];
    if (source !== null) {
      sourceExpectations.push([source, input.type]);
      if ('modifier' in input.value && input.value.modifier) {
        sourceExpectations.push([input.value.modifier.value, 'number']);
        if (input.value.modifier.type === 'mix') {
          sourceExpectations.push([input.value.modifier.color, 'color']);
        }
      }
    } else if (
      'parts' in input.value &&
      definition.value.kind === 'composite'
    ) {
      const parts = Array.isArray(input.value.parts)
        ? input.value.parts
        : [input.value.parts];
      for (const part of parts) {
        for (const field of definition.value.fields) {
          const fieldSource = (part as Record<string, unknown>)[field.key];
          if (typeof fieldSource === 'string') {
            sourceExpectations.push([fieldSource, field.type as TokenType]);
          }
        }
      }
    }
    for (const [authoredSource, expectedType] of sourceExpectations) {
      for (const referencedPath of findReferences(authoredSource)) {
        const referencedValue = _context.values?.get(referencedPath);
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
          )
        ) {
          return invalidSource(input.type);
        }
      }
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

  forProperty(target: TokenPropertyTarget): PropertyTokenContract | null {
    const types = COMPILED_TOKEN_REGISTRY.byProperty.get(target);
    return types ? { property: target, types } : null;
  }
}

export const TOKEN_DOMAIN: TokenDomain = new EngineTokenDomain();
