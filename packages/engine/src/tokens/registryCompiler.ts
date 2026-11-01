import { compositeFieldApplies } from './compositeFieldApplicability';
import { parseSource } from './source/parseSource';
import type { TokenSourceGrammar } from './source/literalParsers';
import {
  STANDARD_TYPE_NORMALIZATION,
  type StandardTypeResolution,
} from './standardTypeNames';
import { evaluateExpression } from './resolution/expression';
import { EXPRESSION_WHITELIST, hardenedParser } from './source/hardenedParser';
import { substituteReferences } from './source/references';
import { validateTokenValue } from './validation';
import type { TokenType } from './types';
import {
  TOKEN_PROPERTY_CONTRACTS,
  type CompositePropertySourceDefinition,
  type TokenPropertyContractDefinition,
  type TokenResolvedKind,
} from './propertyContracts';
import type {
  TokenPropertyTarget,
  TokenAuthoringSchema,
  TokenStandardMapping,
  TokenValue,
  TokenValueFor,
  TokenValueSchema,
} from './registryTypes';

type UntrustedTokenValueSchema =
  | Exclude<TokenValueSchema, { readonly kind: 'composite' }>
  | {
      readonly kind: 'composite';
      readonly resolvedKind: 'typography' | 'effect' | 'stroke';
      readonly cardinality: 'one' | 'one-or-many';
      readonly fields: readonly {
        readonly key: string;
        readonly sourceProperty?: TokenPropertyTarget;
        readonly type?: string;
        readonly required: boolean;
        readonly options?: readonly string[];
        readonly visibleFor?: readonly string[];
      }[];
    };

export interface TokenRegistryDefinition {
  readonly type: string;
  readonly label: string;
  readonly iconKey: string;
  readonly value: UntrustedTokenValueSchema;
  readonly authoring: TokenAuthoringSchema;
  readonly appliesTo: readonly string[];
  readonly defaultValue?: TokenValue;
  readonly standard?: TokenStandardMapping;
}

export type TokenRegistryDefinitionFor<Type extends TokenType> = Omit<
  TokenRegistryDefinition,
  'type' | 'defaultValue' | 'value' | 'appliesTo'
> & {
  readonly type: Type;
  readonly defaultValue?: TokenValueFor<Type>;
  readonly value: TokenValueSchema;
  readonly appliesTo: readonly import('./registryTypes').TokenPropertyTarget[];
};

export interface CompiledTokenRegistry {
  readonly definitions: readonly TokenRegistryDefinition[];
  readonly byType: ReadonlyMap<string, TokenRegistryDefinition>;
  readonly byProperty: ReadonlyMap<string, readonly TokenType[]>;
  readonly byStandardType: ReadonlyMap<
    string,
    readonly TokenRegistryDefinition[]
  >;
}

function fail(type: string, detail: string): never {
  throw new Error(`Token type '${type}': ${detail}`);
}

export function isEmptyTokenSource(type: string, source: string): boolean {
  return source.length === 0 && type === 'fontFamily';
}

function validateAuthoredSource(
  type: string,
  source: string,
  authoring: TokenAuthoringSchema,
): boolean {
  if (isEmptyTokenSource(type, source)) return true;
  const parsed = parseSource(source, type as TokenSourceGrammar);
  if (parsed.kind === 'invalid') return false;
  if (parsed.kind === 'reference') {
    return authoring.functions.includes('reference');
  }
  if (parsed.kind === 'expression') {
    if (!authoring.functions.includes('arithmetic')) return false;
    let index = 0;
    const placeholders = new Set<string>();
    const substituted = substituteReferences(parsed.expr, () => {
      const placeholder = `__ref_${index++}`;
      placeholders.add(placeholder);
      return placeholder;
    });
    try {
      const expression = hardenedParser.parse(substituted);
      return expression
        .symbols()
        .every(
          (symbol) =>
            placeholders.has(symbol) || EXPRESSION_WHITELIST.has(symbol),
        );
    } catch {
      return false;
    }
  }
  if (authoring.kind === 'fields') return false;
  if (authoring.kind === 'number-source' && parsed.value.type === 'dimension') {
    return authoring.units.includes(parsed.value.unit ?? 'unitless');
  }
  return true;
}

/**
 * The authoring schema of one composite part.
 *
 * A part naming a Token type is authored exactly as that Token is. A KEYWORD
 * part — one with no Token type of its own — is a select over its own
 * `options` and accepts no functions at all, because there is no Token type a
 * reference could legally point at.
 */
export function compositeFieldAuthoring(
  field: { readonly type?: string; readonly options?: readonly string[] },
  definitions: ReadonlyMap<string, TokenRegistryDefinition>,
): TokenAuthoringSchema | null {
  if (field.type === undefined) {
    return { kind: 'select', options: field.options ?? [], functions: [] };
  }
  return definitions.get(field.type)?.authoring ?? null;
}

/**
 * The resolved kind one composite part produces. A keyword part is always a
 * string; anything else takes its Token type's kind.
 */
export function compositeFieldResolvedKind(
  field: { readonly type?: string },
  definitions: ReadonlyMap<string, TokenRegistryDefinition>,
): TokenResolvedKind | null {
  if (field.type === undefined) return 'string';
  const definition = definitions.get(field.type);
  return definition ? definition.value.resolvedKind : null;
}

/** The literal grammar that reads a composite part's authored source. */
export function compositeFieldGrammar(field: {
  readonly type?: string;
}): string {
  return field.type ?? 'keyword';
}

function matchesOptions(
  source: string,
  options: readonly string[] | undefined,
): boolean {
  if (!options) return true;
  const parsed = parseSource(source, 'keyword');
  return (
    parsed.kind === 'reference' ||
    parsed.kind === 'expression' ||
    options.includes(source)
  );
}

function validateCompositeParts(
  definition: TokenRegistryDefinition,
  value: TokenValue,
  definitions: ReadonlyMap<string, TokenRegistryDefinition>,
): boolean {
  if (!('parts' in value) || value.parts === undefined) return true;
  if (definition.value.kind !== 'composite') return false;
  const isArray = Array.isArray(value.parts);
  if (definition.value.cardinality === 'one' && isArray) return false;
  if (
    definition.value.cardinality === 'one-or-many' &&
    isArray &&
    value.parts.length === 0
  )
    return false;
  const parts = isArray ? value.parts : [value.parts];
  const allowedFields = new Set(definition.value.fields.map(({ key }) => key));
  for (const part of parts) {
    if (!part || typeof part !== 'object') return false;
    if (Object.keys(part).some((key) => !allowedFields.has(key))) return false;
    for (const field of definition.value.fields) {
      const source = (part as Record<string, unknown>)[field.key];
      if (!compositeFieldApplies(field, part as Record<string, unknown>)) {
        if (source !== undefined) return false;
        continue;
      }
      if (source === undefined) {
        if (field.required) return false;
        continue;
      }
      const fieldAuthoring = compositeFieldAuthoring(field, definitions);
      if (
        !fieldAuthoring ||
        typeof source !== 'string' ||
        !validateAuthoredSource(
          compositeFieldGrammar(field),
          source,
          fieldAuthoring,
        ) ||
        !matchesOptions(source, field.options)
      )
        return false;
    }
  }
  return true;
}

function validatesColorModifier(
  value: TokenValue,
  authoring: TokenAuthoringSchema,
): boolean {
  if (!('modifier' in value) || value.modifier === undefined) return true;
  if (!authoring.functions.includes('color-modifier')) return false;
  const modifier = value.modifier as Record<string, unknown>;
  const expectedKeys =
    modifier.type === 'mix'
      ? ['type', 'value', 'space', 'color']
      : ['type', 'value', 'space'];
  if (
    !['lighten', 'darken', 'alpha', 'mix'].includes(String(modifier.type)) ||
    !['srgb', 'hsl', 'lch', 'p3'].includes(String(modifier.space)) ||
    Object.keys(modifier).some((key) => !expectedKeys.includes(key)) ||
    typeof modifier.value !== 'string'
  ) {
    return false;
  }
  const numericAuthoring: TokenAuthoringSchema = {
    kind: 'number-source',
    units: ['unitless', '%'],
    functions: ['reference', 'arithmetic'],
  };
  if (!validateAuthoredSource('number', modifier.value, numericAuthoring)) {
    return false;
  }
  return (
    modifier.type !== 'mix' ||
    (typeof modifier.color === 'string' &&
      validateAuthoredSource('color', modifier.color, {
        kind: 'color',
        functions: ['reference'],
      }))
  );
}

export type TokenValueSourceExpectation = readonly [
  source: string,
  expectedType: string,
  property?: TokenPropertyTarget,
];

/** A composite part uses the same Property contract as its inspector field. */
export function compositeFieldProperty(
  definition: Pick<TokenRegistryDefinition, 'appliesTo' | 'value'>,
  key: string,
): TokenPropertyTarget | null {
  if (definition.value.kind === 'composite') {
    const field = definition.value.fields.find(
      (candidate) => candidate.key === key,
    );
    if (field?.sourceProperty) return field.sourceProperty;
  }
  const contracts: Readonly<Record<string, TokenPropertyContractDefinition>> =
    TOKEN_PROPERTY_CONTRACTS;
  for (const target of definition.appliesTo) {
    const source = contracts[target]?.source;
    if (source?.kind !== 'composite') continue;
    const field = source.fields.find((candidate) => candidate.key === key);
    if (field) return field.property;
  }
  return null;
}

export function tokenValueSourceExpectations(
  definition: TokenRegistryDefinition,
  value: TokenValue,
): TokenValueSourceExpectation[] {
  const source =
    'source' in value && typeof value.source === 'string' ? value.source : null;
  const expectations: TokenValueSourceExpectation[] = [];
  if (source !== null) {
    expectations.push([source, definition.type]);
    if ('modifier' in value && value.modifier) {
      expectations.push([value.modifier.value, 'number']);
      if (value.modifier.type === 'mix') {
        expectations.push([value.modifier.color, 'color']);
      }
    }
  } else if ('parts' in value && definition.value.kind === 'composite') {
    const parts = Array.isArray(value.parts) ? value.parts : [value.parts];
    for (const part of parts) {
      for (const field of definition.value.fields) {
        const fieldSource = (part as Record<string, unknown>)[field.key];
        if (typeof fieldSource === 'string') {
          expectations.push([
            fieldSource,
            compositeFieldGrammar(field),
            compositeFieldProperty(definition, field.key) ?? undefined,
          ]);
        }
      }
    }
  }
  return expectations;
}

function contextFreeSourceResolves(type: string, source: string): boolean {
  if (isEmptyTokenSource(type, source)) return true;
  const parsed = parseSource(source, type as TokenSourceGrammar);
  if (parsed.kind === 'literal') return true;
  if (parsed.kind !== 'expression') return false;
  return evaluateExpression(parsed.expr, () => undefined) !== undefined;
}

function contextFreeDefaultResolves(
  definition: TokenRegistryDefinition,
  value: TokenValue,
): boolean {
  return tokenValueSourceExpectations(definition, value).every(
    ([source, expectedType]) => contextFreeSourceResolves(expectedType, source),
  );
}

function hasTokenValueDiscriminator(value: unknown): value is TokenValue {
  return !(
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof Reflect.get(value, 'type') !== 'string'
  );
}

export function isValidTokenValue(
  definition: TokenRegistryDefinition,
  value: unknown,
  definitions: ReadonlyMap<string, TokenRegistryDefinition> = new Map([
    [definition.type, definition],
  ]),
): value is TokenValue {
  if (!hasTokenValueDiscriminator(value)) return false;
  const structural = validateTokenValue(definition.type as TokenType, value);
  if (!structural.ok) return false;
  if ('source' in value && typeof value.source === 'string') {
    if (
      !validateAuthoredSource(
        definition.type,
        value.source,
        definition.authoring,
      ) ||
      !validatesColorModifier(value, definition.authoring)
    )
      return false;
    return definition.authoring.kind !== 'select'
      ? true
      : matchesOptions(value.source, definition.authoring.options);
  }
  return validateCompositeParts(definition, value, definitions);
}

function definitionResolvedKind(
  definition: TokenRegistryDefinition,
): TokenResolvedKind {
  return definition.value.resolvedKind;
}

function validateCompositeProjection(
  definition: TokenRegistryDefinition,
  source: CompositePropertySourceDefinition,
  byType: ReadonlyMap<string, TokenRegistryDefinition>,
): void {
  if (definition.value.kind !== 'composite') return;
  const registeredFields = new Map(
    definition.value.fields.map((field) => [field.key, field]),
  );
  const projectedFields = new Map<string, (typeof source.fields)[number]>();
  for (const field of source.fields) {
    if (projectedFields.has(field.key)) {
      fail(
        definition.type,
        `${definition.label} projection duplicates field '${field.key}'`,
      );
    }
    projectedFields.set(field.key, field);
  }
  const registeredKeys = [...registeredFields]
    .filter(([, field]) => field.sourceProperty === undefined)
    .map(([key]) => key)
    .sort();
  const projectedKeys = [...projectedFields.keys()].sort();
  if (registeredKeys.join('\0') !== projectedKeys.join('\0')) {
    fail(
      definition.type,
      `${definition.label} projection must exactly match its registered fields`,
    );
  }

  const sourceFields = definition.value.fields.flatMap((field) =>
    field.sourceProperty === undefined
      ? []
      : [[field.key, { property: field.sourceProperty }] as const],
  );
  for (const [key, projection] of [...projectedFields, ...sourceFields]) {
    const field = registeredFields.get(key)!;
    const fieldResolvedKind = compositeFieldResolvedKind(field, byType);
    const legContract = (
      TOKEN_PROPERTY_CONTRACTS as Readonly<
        Record<string, TokenPropertyContractDefinition>
      >
    )[projection.property];
    if (
      !legContract?.source ||
      legContract.source.kind === 'composite' ||
      legContract.resolvedKind !== fieldResolvedKind
    ) {
      fail(
        definition.type,
        `${definition.label} projection field '${key}' has an incompatible Property leg '${projection.property}'`,
      );
    }
    const registeredOptions = field.options ?? [];
    const legOptions =
      legContract.source.kind === 'atomic'
        ? (legContract.source.options ?? [])
        : [];
    if (
      registeredOptions.length !== legOptions.length ||
      registeredOptions.some((option, index) => option !== legOptions[index])
    ) {
      fail(
        definition.type,
        `${definition.label} projection field '${key}' options do not match Property leg '${projection.property}'`,
      );
    }
  }
}

/**
 * What an incoming `$type` resolved to.
 *
 * `retired` and `unknown` are different answers: the first is a concept we
 * chose not to model and can name, the second is a spelling we have never
 * heard of. A surface that collapsed them would tell an author their perfectly
 * ordinary Boolean token was a typo.
 */
export type StandardTypeLookup =
  | {
      readonly kind: 'definition';
      readonly definition: TokenRegistryDefinition;
      /** Present when the source concept is not the target concept. */
      readonly convertedFrom?: string;
    }
  | { readonly kind: 'ambiguous' }
  | { readonly kind: 'retired'; readonly reason: string }
  | { readonly kind: 'unknown' };

/**
 * Resolve one incoming `$type` against the registry and the alias table.
 *
 * The alias table wins, because a spelling listed there is by construction one
 * we do not emit. A canonical spelling shared by several Crystal types (every
 * length is DTCG's `dimension`) needs the exact type out of our own extension
 * metadata — except when one of those types IS the spelling, which is what
 * lets a plain DTCG `dimension` land on Dimension rather than fail as
 * ambiguous.
 */
export function resolveStandardTokenType(
  registry: CompiledTokenRegistry,
  standardType: string,
  options: {
    /** Exact Crystal type carried by our own extension metadata, if any. */
    readonly exactType?: string;
    /** Whether the wire value carries a unit — decides a by-value alias. */
    readonly dimensional?: boolean;
  } = {},
): StandardTypeLookup {
  const alias: StandardTypeResolution | undefined =
    Object.prototype.hasOwnProperty.call(
      STANDARD_TYPE_NORMALIZATION,
      standardType,
    )
      ? STANDARD_TYPE_NORMALIZATION[standardType]
      : undefined;
  if (alias) {
    if (alias.kind === 'retired')
      return { kind: 'retired', reason: alias.reason };
    const type =
      alias.kind === 'by-value'
        ? options.dimensional
          ? alias.dimensional
          : alias.unitless
        : alias.type;
    const definition = registry.byType.get(type);
    if (!definition) return { kind: 'unknown' };
    const converted = alias.kind === 'by-value' || alias.converted === true;
    return converted
      ? { kind: 'definition', definition, convertedFrom: standardType }
      : { kind: 'definition', definition };
  }

  const mapped = registry.byStandardType.get(standardType) ?? [];
  if (mapped.length === 0) return { kind: 'unknown' };
  if (mapped.length === 1)
    return { kind: 'definition', definition: mapped[0]! };
  const exact =
    options.exactType === undefined
      ? undefined
      : mapped.find(({ type }) => type === options.exactType);
  if (exact) return { kind: 'definition', definition: exact };
  const named = mapped.filter(({ type }) => type === standardType);
  return named.length === 1
    ? { kind: 'definition', definition: named[0]! }
    : { kind: 'ambiguous' };
}

function validateStandardTypeNormalization(
  byType: ReadonlyMap<string, TokenRegistryDefinition>,
  canonicalSpellings: ReadonlySet<string>,
): void {
  for (const [spelling, resolution] of Object.entries(
    STANDARD_TYPE_NORMALIZATION,
  )) {
    if (canonicalSpellings.has(spelling)) {
      throw new Error(
        `Standard alias '${spelling}' shadows a canonical $type this registry emits`,
      );
    }
    const named =
      resolution.kind === 'type'
        ? [resolution.type]
        : resolution.kind === 'by-value'
          ? [resolution.unitless, resolution.dimensional]
          : [];
    for (const type of named) {
      if (!byType.has(type)) {
        throw new Error(
          `Standard alias '${spelling}' names missing Token type '${type}'`,
        );
      }
    }
  }
}

export function compileTokenTypeRegistry(
  definitions: readonly TokenRegistryDefinition[],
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

  const standardMappings = new Map<string, TokenRegistryDefinition[]>();
  for (const definition of definitions) {
    if (
      definition.defaultValue !== undefined &&
      (!isValidTokenValue(definition, definition.defaultValue, byType) ||
        !contextFreeDefaultResolves(definition, definition.defaultValue))
    ) {
      fail(
        definition.type,
        'defaultValue does not validate against its value schema',
      );
    }

    if (definition.value.kind === 'composite') {
      if (
        definition.authoring.kind !== 'fields' ||
        definition.authoring.cardinality !== definition.value.cardinality
      ) {
        fail(
          definition.type,
          'composite authoring cardinality must match its value schema',
        );
      }
      const fieldKeys = new Set<string>();
      for (const field of definition.value.fields) {
        if (fieldKeys.has(field.key))
          fail(definition.type, `duplicate composite field '${field.key}'`);
        fieldKeys.add(field.key);
        if (field.type === undefined) {
          if (!field.options || field.options.length === 0) {
            fail(
              definition.type,
              `composite field '${field.key}' is a keyword part and must enumerate its options`,
            );
          }
        } else if (!byType.has(field.type)) {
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
      const contract = (
        TOKEN_PROPERTY_CONTRACTS as Readonly<
          Record<string, TokenPropertyContractDefinition>
        >
      )[property];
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
      if (
        resolvedKind === 'number' &&
        (definition.authoring.kind !== 'number-source' ||
          contract.source?.kind !== 'numeric')
      ) {
        fail(
          definition.type,
          `Property contract '${property}' has no executable numeric source policy`,
        );
      }
      if (
        (resolvedKind === 'color' ||
          resolvedKind === 'boolean' ||
          resolvedKind === 'string') &&
        contract.source?.kind !== 'atomic'
      ) {
        fail(
          definition.type,
          `Property contract '${property}' has no executable atomic source policy`,
        );
      }
      if (
        (resolvedKind === 'typography' ||
          resolvedKind === 'effect' ||
          resolvedKind === 'stroke') &&
        contract.source?.kind !== 'composite'
      ) {
        fail(
          definition.type,
          `Property contract '${property}' has no executable composite source policy`,
        );
      }
      if (contract.source?.kind === 'composite') {
        validateCompositeProjection(definition, contract.source, byType);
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

  validateStandardTypeNormalization(byType, new Set(standardMappings.keys()));

  return {
    definitions: Object.freeze([...definitions]),
    byType,
    byProperty,
    byStandardType: new Map(
      [...standardMappings].map(([type, mapped]) => [
        type,
        Object.freeze([...mapped]),
      ]),
    ),
  };
}
