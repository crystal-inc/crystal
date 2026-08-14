import { parseSource } from '../variables/source/parseSource';
import { evaluateExpression } from '../variables/resolution/expression';
import { validateVariableValue } from '../variables/validation';
import type { AnyVariableValue, VariableType } from '../variables/types';
import { TOKEN_PROPERTY_CONTRACTS } from './propertyContracts';
import type {
  TokenAuthoringSchema,
  TokenResolvedKind,
  TokenStandardMapping,
  TokenType,
  TokenValue,
  TokenValueFor,
  TokenValueSchema,
} from './types';

export interface TokenRegistryDefinition {
  readonly type: string;
  readonly label: string;
  readonly iconKey: string;
  readonly value: TokenValueSchema;
  readonly authoring: TokenAuthoringSchema;
  readonly appliesTo: readonly string[];
  readonly defaultValue?: TokenValue;
  readonly standard?: TokenStandardMapping;
}

export type TokenRegistryDefinitionFor<Type extends TokenType> = Omit<
  TokenRegistryDefinition,
  'type' | 'defaultValue'
> & {
  readonly type: Type;
  readonly defaultValue?: TokenValueFor<Type>;
};

export interface CompileTokenRegistryOptions {
  readonly requireAllTypes?: boolean;
}

export interface CompiledTokenRegistry {
  readonly definitions: readonly TokenRegistryDefinition[];
  readonly byType: ReadonlyMap<string, TokenRegistryDefinition>;
  readonly byProperty: ReadonlyMap<string, readonly TokenType[]>;
}

const REQUIRED_TYPES: readonly TokenType[] = [
  'color',
  'number',
  'boolean',
  'string',
  'dimension',
  'opacity',
  'sizing',
  'spacing',
  'borderRadius',
  'borderWidth',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'fontFamily',
  'fontWeight',
  'textCase',
  'textDecoration',
  'asset',
  'other',
  'typography',
  'boxShadow',
  'border',
];

function fail(type: string, detail: string): never {
  throw new Error(`Token type '${type}': ${detail}`);
}

function validateAtomicSource(type: string, source: string): boolean {
  if (
    source.length === 0 &&
    (type === 'string' ||
      type === 'fontFamily' ||
      type === 'asset' ||
      type === 'other')
  ) {
    return true;
  }
  const parsed = parseSource(source, type as VariableType);
  if (parsed.kind === 'invalid') return false;
  if (parsed.kind === 'expression') {
    return evaluateExpression(parsed.expr, () => 0) !== undefined;
  }
  return true;
}

function matchesOptions(
  source: string,
  options: readonly string[] | undefined,
): boolean {
  if (!options) return true;
  const parsed = parseSource(source, 'string');
  return (
    parsed.kind === 'reference' ||
    parsed.kind === 'expression' ||
    options.includes(source)
  );
}

function validateCompositeParts(
  definition: TokenRegistryDefinition,
  value: TokenValue,
): boolean {
  if (!('parts' in value) || value.parts === undefined) return true;
  const parts = Array.isArray(value.parts) ? value.parts : [value.parts];
  for (const part of parts) {
    if (!part || typeof part !== 'object') return false;
    for (const field of definition.value.kind === 'composite'
      ? definition.value.fields
      : []) {
      const source = (part as Record<string, unknown>)[field.key];
      if (source === undefined) {
        if (field.required) return false;
        continue;
      }
      if (
        typeof source !== 'string' ||
        !validateAtomicSource(field.type, source) ||
        !matchesOptions(source, field.options)
      )
        return false;
    }
  }
  return true;
}

export function isValidTokenValue(
  definition: TokenRegistryDefinition,
  value: TokenValue,
): boolean {
  const structural = validateVariableValue(
    definition.type as VariableType,
    value as AnyVariableValue,
  );
  if (!structural.ok) return false;
  if ('source' in value && typeof value.source === 'string') {
    if (!validateAtomicSource(definition.type, value.source)) return false;
    return definition.authoring.kind !== 'select'
      ? true
      : matchesOptions(value.source, definition.authoring.options);
  }
  return validateCompositeParts(definition, value);
}

function definitionResolvedKind(
  definition: TokenRegistryDefinition,
): TokenResolvedKind {
  return definition.value.resolvedKind;
}

export function compileTokenTypeRegistry(
  definitions: readonly TokenRegistryDefinition[],
  options: CompileTokenRegistryOptions = {},
): CompiledTokenRegistry {
  const byType = new Map<string, TokenRegistryDefinition>();
  for (const definition of definitions) {
    if (byType.has(definition.type))
      fail(definition.type, `duplicate Token type '${definition.type}'`);
    if (!definition.label.trim())
      fail(definition.type, 'label must not be empty');
    if (!definition.iconKey.trim())
      fail(definition.type, 'iconKey must not be empty');
    byType.set(definition.type, definition);
  }

  if (options.requireAllTypes) {
    for (const type of REQUIRED_TYPES) {
      if (!byType.has(type))
        throw new Error(`Registry is missing Token type '${type}'`);
    }
    if (byType.size !== REQUIRED_TYPES.length) {
      throw new Error(
        `Registry must contain exactly ${REQUIRED_TYPES.length} Token types`,
      );
    }
  }

  const standardMappings = new Map<string, TokenRegistryDefinition[]>();
  for (const definition of definitions) {
    if (
      definition.defaultValue !== undefined &&
      !isValidTokenValue(definition, definition.defaultValue)
    ) {
      fail(
        definition.type,
        'defaultValue does not validate against its value schema',
      );
    }

    if (definition.value.kind === 'composite') {
      const fieldKeys = new Set<string>();
      for (const field of definition.value.fields) {
        if (fieldKeys.has(field.key))
          fail(definition.type, `duplicate composite field '${field.key}'`);
        fieldKeys.add(field.key);
        if (!REQUIRED_TYPES.includes(field.type as TokenType)) {
          fail(
            definition.type,
            `composite field '${field.key}' references missing Token type '${field.type}'`,
          );
        }
      }
    }

    const appliedProperties = new Set<string>();
    for (const property of definition.appliesTo) {
      if (appliedProperties.has(property)) {
        fail(
          definition.type,
          `duplicates Property contract '${property}' in appliesTo`,
        );
      }
      appliedProperties.add(property);
    }

    for (const property of definition.appliesTo) {
      const contract = TOKEN_PROPERTY_CONTRACTS[property];
      if (!contract)
        fail(
          definition.type,
          `references missing Property contract '${property}'`,
        );
      const resolvedKind = definitionResolvedKind(definition);
      if (contract.resolvedKind !== resolvedKind) {
        fail(
          definition.type,
          `Property contract '${property}' requires '${contract.resolvedKind}', received '${resolvedKind}'`,
        );
      }
    }

    if (definition.standard) {
      const list = standardMappings.get(definition.standard.dtcgType) ?? [];
      list.push(definition);
      standardMappings.set(definition.standard.dtcgType, list);
    }
  }

  for (const [mapping, mappedDefinitions] of standardMappings) {
    if (
      mappedDefinitions.length > 1 &&
      mappedDefinitions.some(
        ({ standard }) => standard?.disambiguation !== 'crystal-type',
      )
    ) {
      throw new Error(
        `Standard mapping '${mapping}' is ambiguous without an explicit policy`,
      );
    }
  }

  const byProperty = new Map<string, TokenType[]>();
  for (const definition of definitions) {
    for (const property of definition.appliesTo) {
      const types = byProperty.get(property) ?? [];
      types.push(definition.type as TokenType);
      byProperty.set(property, types);
    }
  }

  return {
    definitions: Object.freeze([...definitions]),
    byType,
    byProperty,
  };
}
