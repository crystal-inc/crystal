import { compositeFieldApplies } from './compositeFieldApplicability';
import { canonicalJsonStringify, deepFreeze } from '@repo/shared';
import type { TokenStore } from './TokenStore';
import type { ColorModifier } from './types';
import {
  parseTokenValue,
  serializeTokenValue,
} from './serialization/valueCodec';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import {
  isValidTokenValue,
  resolveStandardTokenType,
  type TokenRegistryDefinition,
} from './registryCompiler';
import { parseSource } from './source/parseSource';
import {
  prepareTokenStoreImport,
  serializeTokenStore,
  diagnostic as addDiagnostic,
  exactKeys,
  isRecord,
  readIdentity,
  type MutableDiagnostic,
  type PersistedToken,
  type PrepareTokenStoreImportResult,
  type SerializedTokenStoreV1,
  type TokenStoreDiagnostic,
  type TokenStoreImportMode,
} from './tokenStoreCodec';
import type { TokenType, TokenValue } from './registryTypes';

export const CRYSTAL_TOKEN_EXTENSION_KEY = 'org.crystal.tokens';

export interface CrystalTokenStandardMetadata {
  readonly tokenId: string;
  readonly type?: TokenType;
  readonly authoredValue: TokenValue;
  readonly modifier?: ColorModifier;
}

export interface StandardTokenEntry {
  readonly $value: unknown;
  readonly $type: string;
  readonly $description?: string;
  readonly $extensions?: Readonly<Record<string, unknown>>;
}

export interface StandardTokenTree {
  readonly [key: string]: StandardTokenEntry | StandardTokenTree;
}

export interface StandardTokenSet {
  readonly id: string;
  readonly name: string;
  readonly tokens: StandardTokenTree;
}

export interface SerializedStandardTokenStoreV1 {
  readonly kind: 'crystal-standard-token-store';
  readonly schemaVersion: 1;
  readonly tokenSets: Readonly<Record<string, StandardTokenSet>>;
  readonly themes: SerializedTokenStoreV1['themes'];
  readonly themeGroups: SerializedTokenStoreV1['themeGroups'];
  readonly activeThemes: SerializedTokenStoreV1['activeThemes'];
  readonly tokenSetOrder: SerializedTokenStoreV1['tokenSetOrder'];
  readonly tokenSetStatuses: SerializedTokenStoreV1['tokenSetStatuses'];
  readonly metadata?: SerializedTokenStoreV1['metadata'];
}

export class TokenStoreCodecError extends Error {
  readonly diagnostics: readonly TokenStoreDiagnostic[];

  constructor(diagnostics: readonly TokenStoreDiagnostic[]) {
    super(diagnostics[0]?.message ?? 'Token store codec failed', {
      cause: diagnostics,
    });
    this.name = 'TokenStoreCodecError';
    this.diagnostics = deepFreeze(structuredClone(diagnostics));
  }
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function extensionFor(
  token: PersistedToken,
  ambiguous: boolean,
): Record<string, unknown> {
  const metadata: Record<string, unknown> = {
    tokenId: token.id,
    authoredValue: structuredClone(token.value),
  };
  if (ambiguous) metadata.type = token.type;
  if (
    token.type === 'color' &&
    'modifier' in token.value &&
    token.value.modifier
  ) {
    metadata.modifier = structuredClone(token.value.modifier);
  }
  return { [CRYSTAL_TOKEN_EXTENSION_KEY]: metadata };
}

function standardEntry(token: PersistedToken): StandardTokenEntry {
  const definition = COMPILED_TOKEN_REGISTRY.byType.get(token.type);
  if (!definition?.standard) {
    throw new TokenStoreCodecError([
      {
        code: 'unsupported-value',
        path: ['tokens', token.id, 'type'],
        message: `Token type '${token.type}' has no standard mapping`,
      },
    ]);
  }
  const mapped =
    COMPILED_TOKEN_REGISTRY.byStandardType.get(definition.standard.dtcgType) ??
    [];
  return {
    $value: serializeTokenValue(token.value, token.type),
    $type: definition.standard.dtcgType,
    ...(token.description === undefined
      ? {}
      : { $description: token.description }),
    $extensions: extensionFor(token, mapped.length > 1),
  };
}

interface MutableTreeNode {
  [key: string]: StandardTokenEntry | MutableTreeNode;
}

function insertEntry(root: MutableTreeNode, token: PersistedToken): void {
  const segments = token.path.split('.');
  let current = root;
  for (const [index, segment] of segments.entries()) {
    const last = index === segments.length - 1;
    const existing = current[segment];
    if (last) {
      if (existing !== undefined) {
        throw new TokenStoreCodecError([
          {
            code: 'duplicate-path',
            path: ['tokens', token.id, 'path'],
            message: `Token path '${token.path}' conflicts with a standard Token group`,
          },
        ]);
      }
      current[segment] = standardEntry(token);
      continue;
    }
    if (existing && '$value' in existing) {
      throw new TokenStoreCodecError([
        {
          code: 'duplicate-path',
          path: ['tokens', token.id, 'path'],
          message: `Token path '${token.path}' conflicts with a standard Token entry`,
        },
      ]);
    }
    if (!existing) current[segment] = Object.create(null) as MutableTreeNode;
    current = current[segment] as MutableTreeNode;
  }
}

/** Registry-driven DTCG-compatible projection with canonical Crystal domain metadata. */
export function serializeTokenStoreToStandard(
  store: TokenStore,
): SerializedStandardTokenStoreV1 {
  const native = serializeTokenStore(store);
  const tokenSets: Record<string, StandardTokenSet> = Object.create(null);
  for (const setId of native.tokenSetOrder) {
    const tokenSet = native.tokenSets[setId]!;
    const tree: MutableTreeNode = Object.create(null);
    for (const token of Object.values(native.tokens)
      .filter((candidate) => candidate.tokenSetId === setId)
      .sort((left, right) => compareStrings(left.path, right.path))) {
      insertEntry(tree, token);
    }
    tokenSets[setId] = { id: setId, name: tokenSet.name, tokens: tree };
  }
  return deepFreeze({
    kind: 'crystal-standard-token-store',
    schemaVersion: 1,
    tokenSets,
    themes: native.themes,
    themeGroups: native.themeGroups,
    activeThemes: native.activeThemes,
    tokenSetOrder: native.tokenSetOrder,
    tokenSetStatuses: native.tokenSetStatuses,
    ...(native.metadata ? { metadata: native.metadata } : {}),
  });
}

function parseCrystalMetadata(
  extensions: unknown,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): Record<string, unknown> | null {
  if (extensions === undefined) return null;
  if (!isRecord(extensions)) {
    addDiagnostic(
      diagnostics,
      'malformed-value',
      path,
      'Expected $extensions to be an object',
    );
    return null;
  }
  const crystal = extensions[CRYSTAL_TOKEN_EXTENSION_KEY];
  if (crystal === undefined) return null;
  if (!isRecord(crystal)) {
    addDiagnostic(
      diagnostics,
      'malformed-value',
      [...path, CRYSTAL_TOKEN_EXTENSION_KEY],
      'Expected Crystal metadata to be an object',
    );
    return null;
  }
  exactKeys(
    crystal,
    new Set(['tokenId', 'type', 'authoredValue', 'modifier']),
    new Set(['tokenId', 'authoredValue']),
    [...path, CRYSTAL_TOKEN_EXTENSION_KEY],
    diagnostics,
  );
  return crystal;
}

function validateCompositeWireValue(
  raw: unknown,
  definition: (typeof COMPILED_TOKEN_REGISTRY.definitions)[number],
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): void {
  if (definition.value.kind !== 'composite' || typeof raw === 'string') return;
  const parts = Array.isArray(raw) ? raw : [raw];
  if (definition.value.cardinality === 'one' && Array.isArray(raw)) {
    addDiagnostic(
      diagnostics,
      'malformed-value',
      path,
      'Composite does not allow multiple values',
    );
  }
  if (parts.length === 0) {
    addDiagnostic(
      diagnostics,
      'malformed-value',
      path,
      'Composite array cannot be empty',
    );
  }
  const allFields = definition.value.fields;
  parts.forEach((part, index) => {
    const partPath = Array.isArray(raw) ? [...path, index] : path;
    if (!isRecord(part)) {
      addDiagnostic(
        diagnostics,
        'malformed-value',
        partPath,
        'Expected composite fields',
      );
      return;
    }
    const fields = allFields.filter((field) =>
      compositeFieldApplies(field, part),
    );
    const allowed = new Set(fields.map(({ key }) => key));
    const required = new Set(
      fields.filter((field) => field.required).map((field) => field.key),
    );
    exactKeys(part, allowed, required, partPath, diagnostics);
    for (const field of fields) {
      const fieldValue = part[field.key];
      if (fieldValue === undefined) continue;
      if (field.type === undefined) {
        // A keyword part carries its own enumeration and no Token type, so the
        // wire value is a bare string and nothing else.
        if (typeof fieldValue !== 'string') {
          addDiagnostic(
            diagnostics,
            'malformed-value',
            [...partPath, field.key],
            `Expected a keyword for '${field.key}'`,
          );
        }
        continue;
      }
      const fieldDefinition = COMPILED_TOKEN_REGISTRY.byType.get(field.type);
      if (
        !fieldDefinition ||
        !isValidAtomicStandardWireValue(fieldValue, fieldDefinition)
      ) {
        addDiagnostic(
          diagnostics,
          'malformed-value',
          [...partPath, field.key],
          `Expected a standard '${field.type}' value or reference`,
        );
      }
    }
  });
}

function isValidAtomicStandardWireValue(
  raw: unknown,
  definition: TokenRegistryDefinition,
): boolean {
  if (typeof raw === 'string') return true;
  if (definition.value.kind !== 'atomic') return false;
  switch (definition.value.resolvedKind) {
    case 'number':
      return typeof raw === 'number';
    case 'boolean':
      return typeof raw === 'boolean';
    case 'color':
    case 'string':
      return false;
  }
}

/**
 * Does this wire value carry a unit?
 *
 * Decides a by-value alias: Tokens Studio writes both `1.5` (a ratio) and
 * `"24px"` (a length) as `lineHeights`, and only the value says which. A
 * reference or expression is read as a length, which is the type that accepts
 * every unit — narrowing it to a ratio would reject a source we can carry.
 */
function isDimensionalWireValue(raw: unknown): boolean {
  if (typeof raw === 'number') return false;
  if (typeof raw !== 'string') return false;
  const parsed = parseSource(raw, 'dimension');
  return parsed.kind !== 'literal' || parsed.value.type !== 'dimension'
    ? true
    : parsed.value.unit !== null;
}

interface FlattenContext {
  readonly setId: string;
  readonly diagnostics: MutableDiagnostic[];
  /** Non-fatal notices: what the importer did with a foreign or retired type. */
  readonly notices: MutableDiagnostic[];
  readonly tokens: Record<string, PersistedToken>;
  readonly paths: Set<string>;
  nextGeneratedId: number;
}

function visitStandardTree(
  node: Record<string, unknown>,
  pathSegments: readonly string[],
  sourcePath: readonly (string | number)[],
  inheritedType: string | undefined,
  context: FlattenContext,
): void {
  if (
    Object.prototype.hasOwnProperty.call(node, '$type') &&
    typeof node.$type !== 'string'
  ) {
    addDiagnostic(
      context.diagnostics,
      'malformed-value',
      [...sourcePath, '$type'],
      'Expected a string',
    );
  }
  const groupType = typeof node.$type === 'string' ? node.$type : inheritedType;
  for (const [key, rawChild] of Object.entries(node)) {
    if (key.startsWith('$')) {
      if (!['$type', '$description', '$extensions'].includes(key)) {
        addDiagnostic(
          context.diagnostics,
          'unknown-field',
          [...sourcePath, key],
          `Unknown group field '${key}'`,
        );
      }
      continue;
    }
    const childPath = [...sourcePath, key];
    if (!isRecord(rawChild)) {
      addDiagnostic(
        context.diagnostics,
        'malformed-value',
        childPath,
        'Expected a Token entry or group',
      );
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(rawChild, '$value')) {
      visitStandardTree(
        rawChild,
        [...pathSegments, key],
        childPath,
        groupType,
        context,
      );
      continue;
    }
    exactKeys(
      rawChild,
      new Set(['$value', '$type', '$description', '$extensions']),
      new Set(['$value']),
      childPath,
      context.diagnostics,
    );
    if (
      Object.prototype.hasOwnProperty.call(rawChild, '$type') &&
      typeof rawChild.$type !== 'string'
    ) {
      addDiagnostic(
        context.diagnostics,
        'malformed-value',
        [...childPath, '$type'],
        'Expected a string',
      );
      continue;
    }
    const standardType =
      typeof rawChild.$type === 'string' ? rawChild.$type : groupType;
    if (!standardType) {
      addDiagnostic(
        context.diagnostics,
        'missing-field',
        [...childPath, '$type'],
        'Missing standard Token type',
      );
      continue;
    }
    const metadata = parseCrystalMetadata(
      rawChild.$extensions,
      [...childPath, '$extensions'],
      context.diagnostics,
    );
    const lookup = resolveStandardTokenType(
      COMPILED_TOKEN_REGISTRY,
      standardType,
      {
        ...(typeof metadata?.type === 'string'
          ? { exactType: metadata.type }
          : {}),
        dimensional: isDimensionalWireValue(rawChild.$value),
      },
    );
    if (lookup.kind === 'retired') {
      // Skipped, but never in silence: the notice names the Token and why.
      addDiagnostic(
        context.notices,
        'retired-type',
        [...childPath, '$type'],
        `Skipped retired standard type '${standardType}': ${lookup.reason}`,
      );
      continue;
    }
    if (lookup.kind === 'unknown') {
      addDiagnostic(
        context.diagnostics,
        'unknown-type',
        [...childPath, '$type'],
        `Unknown standard type '${standardType}'`,
      );
      continue;
    }
    if (lookup.kind === 'ambiguous') {
      addDiagnostic(
        context.diagnostics,
        'ambiguous-type',
        [...childPath, '$type'],
        `Standard type '${standardType}' requires exact Crystal type metadata`,
      );
      continue;
    }
    const definition = lookup.definition;
    if (metadata?.type !== undefined && metadata.type !== definition.type) {
      addDiagnostic(
        context.diagnostics,
        'unknown-type',
        [...childPath, '$extensions', CRYSTAL_TOKEN_EXTENSION_KEY, 'type'],
        `Crystal type '${String(metadata.type)}' does not map to '${standardType}'`,
      );
      continue;
    }
    if (lookup.convertedFrom !== undefined) {
      addDiagnostic(
        context.notices,
        'converted-type',
        [...childPath, '$type'],
        `Converted standard type '${lookup.convertedFrom}' to '${definition.type}'`,
      );
    }
    if (metadata?.modifier !== undefined && definition.type !== 'color') {
      addDiagnostic(
        context.diagnostics,
        'unsupported-value',
        [...childPath, '$extensions', CRYSTAL_TOKEN_EXTENSION_KEY, 'modifier'],
        'Crystal color modifier metadata is only valid for Color Tokens',
      );
      continue;
    }
    const diagnosticsBeforeWireValidation = context.diagnostics.length;
    if (definition.value.kind === 'composite') {
      validateCompositeWireValue(
        rawChild.$value,
        definition,
        [...childPath, '$value'],
        context.diagnostics,
      );
    } else if (!isValidAtomicStandardWireValue(rawChild.$value, definition)) {
      addDiagnostic(
        context.diagnostics,
        'malformed-value',
        [...childPath, '$value'],
        `Expected a standard '${definition.type}' value or reference`,
      );
    }
    if (context.diagnostics.length > diagnosticsBeforeWireValidation) continue;
    const parsedStandardValue = parseTokenValue(
      rawChild.$value,
      definition.type as TokenType,
    );
    if (
      !isValidTokenValue(
        definition,
        parsedStandardValue,
        COMPILED_TOKEN_REGISTRY.byType,
      )
    ) {
      addDiagnostic(
        context.diagnostics,
        'unsupported-value',
        [...childPath, '$value'],
        `Value does not satisfy the '${definition.type}' registry schema`,
      );
      continue;
    }
    const authoredValue = metadata?.authoredValue;
    if (
      authoredValue !== undefined &&
      !isValidTokenValue(
        definition,
        authoredValue,
        COMPILED_TOKEN_REGISTRY.byType,
      )
    ) {
      addDiagnostic(
        context.diagnostics,
        'malformed-value',
        [
          ...childPath,
          '$extensions',
          CRYSTAL_TOKEN_EXTENSION_KEY,
          'authoredValue',
        ],
        `Authored value does not satisfy the '${definition.type}' registry schema`,
      );
      continue;
    }
    const authoredWireValue =
      authoredValue === undefined
        ? undefined
        : serializeTokenValue(
            authoredValue as TokenValue,
            definition.type as TokenType,
          );
    let value =
      authoredValue !== undefined &&
      canonicalJsonStringify(authoredWireValue) ===
        canonicalJsonStringify(rawChild.$value)
        ? (structuredClone(authoredValue) as TokenValue)
        : parsedStandardValue;
    if (definition.type === 'color' && metadata?.modifier !== undefined) {
      if (!isRecord(metadata.modifier)) {
        addDiagnostic(
          context.diagnostics,
          'malformed-value',
          [
            ...childPath,
            '$extensions',
            CRYSTAL_TOKEN_EXTENSION_KEY,
            'modifier',
          ],
          'Expected a color modifier object',
        );
      } else {
        value = {
          ...value,
          modifier: structuredClone(metadata.modifier),
        } as TokenValue;
      }
    }
    if (!isValidTokenValue(definition, value, COMPILED_TOKEN_REGISTRY.byType)) {
      addDiagnostic(
        context.diagnostics,
        'unsupported-value',
        [...childPath, '$value'],
        `Value does not satisfy the '${definition.type}' registry schema`,
      );
      continue;
    }
    if (
      rawChild.$description !== undefined &&
      typeof rawChild.$description !== 'string'
    ) {
      addDiagnostic(
        context.diagnostics,
        'malformed-value',
        [...childPath, '$description'],
        'Expected a string',
      );
      continue;
    }
    const tokenPath = [...pathSegments, key].join('.');
    if (context.paths.has(tokenPath)) {
      addDiagnostic(
        context.diagnostics,
        'duplicate-path',
        childPath,
        `Duplicate Token path '${tokenPath}'`,
      );
      continue;
    }
    context.paths.add(tokenPath);
    const tokenId =
      metadata === null
        ? `standard:${context.setId}:${context.nextGeneratedId++}`
        : readIdentity(
            metadata.tokenId,
            [
              ...childPath,
              '$extensions',
              CRYSTAL_TOKEN_EXTENSION_KEY,
              'tokenId',
            ],
            context.diagnostics,
          );
    if (tokenId === null) continue;
    if (Object.prototype.hasOwnProperty.call(context.tokens, tokenId)) {
      addDiagnostic(
        context.diagnostics,
        'collision',
        childPath,
        `Duplicate Token id '${tokenId}'`,
      );
      continue;
    }
    context.tokens[tokenId] = {
      id: tokenId,
      tokenSetId: context.setId,
      path: tokenPath,
      type: definition.type as TokenType,
      value,
      ...(rawChild.$description === undefined
        ? {}
        : { description: rawChild.$description }),
    };
  }
}

/** Parse the standard projection to the same native preflight plan, without writing. */
function prepareStandardTokenStoreImportUnsafe(
  store: TokenStore,
  input: unknown,
  mode: TokenStoreImportMode,
): PrepareTokenStoreImportResult {
  if (!isRecord(input) || input.kind !== 'crystal-standard-token-store') {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'unsupported-schema',
          path: ['kind'],
          message: `Expected crystal-standard-token-store, received ${String(isRecord(input) ? input.kind : undefined)}`,
        },
      ],
    };
  }
  const diagnostics: MutableDiagnostic[] = [];
  const notices: MutableDiagnostic[] = [];
  exactKeys(
    input,
    new Set([
      'kind',
      'schemaVersion',
      'tokenSets',
      'themes',
      'themeGroups',
      'activeThemes',
      'tokenSetOrder',
      'tokenSetStatuses',
      'metadata',
    ]),
    new Set([
      'kind',
      'schemaVersion',
      'tokenSets',
      'themes',
      'themeGroups',
      'activeThemes',
      'tokenSetOrder',
      'tokenSetStatuses',
    ]),
    [],
    diagnostics,
  );
  if (input.schemaVersion !== 1) {
    addDiagnostic(
      diagnostics,
      'unsupported-schema',
      ['schemaVersion'],
      'Unsupported standard Token store version',
    );
  }
  const tokenSets = isRecord(input.tokenSets) ? input.tokenSets : {};
  if (!isRecord(input.tokenSets))
    addDiagnostic(
      diagnostics,
      'malformed-value',
      ['tokenSets'],
      'Expected an object',
    );
  const nativeTokenSets: Record<string, { id: string; name: string }> =
    Object.create(null);
  const nativeTokens: Record<string, PersistedToken> = Object.create(null);
  for (const [recordId, rawSet] of Object.entries(tokenSets)) {
    const path = ['tokenSets', recordId] as const;
    if (!isRecord(rawSet)) {
      addDiagnostic(
        diagnostics,
        'malformed-value',
        path,
        'Expected a Token Set object',
      );
      continue;
    }
    exactKeys(
      rawSet,
      new Set(['id', 'name', 'tokens']),
      new Set(['id', 'name', 'tokens']),
      path,
      diagnostics,
    );
    if (
      rawSet.id !== recordId ||
      typeof rawSet.name !== 'string' ||
      !isRecord(rawSet.tokens)
    ) {
      if (rawSet.id !== recordId)
        addDiagnostic(
          diagnostics,
          'invalid-id',
          [...path, 'id'],
          'Token Set id must match its key',
        );
      if (typeof rawSet.name !== 'string')
        addDiagnostic(
          diagnostics,
          'malformed-value',
          [...path, 'name'],
          'Expected a name',
        );
      if (!isRecord(rawSet.tokens))
        addDiagnostic(
          diagnostics,
          'malformed-value',
          [...path, 'tokens'],
          'Expected a Token tree',
        );
      continue;
    }
    nativeTokenSets[recordId] = { id: recordId, name: rawSet.name };
    visitStandardTree(rawSet.tokens, [], [...path, 'tokens'], undefined, {
      setId: recordId,
      diagnostics,
      notices,
      tokens: nativeTokens,
      paths: new Set(),
      nextGeneratedId: 0,
    });
  }
  if (diagnostics.length > 0)
    return { ok: false, diagnostics: deepFreeze(diagnostics) };

  const native = {
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens: nativeTokens,
    tokenSets: nativeTokenSets,
    themes: input.themes,
    themeGroups: input.themeGroups,
    activeThemes: input.activeThemes,
    tokenSetOrder: input.tokenSetOrder,
    tokenSetStatuses: input.tokenSetStatuses,
    ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
  };
  const prepared = prepareTokenStoreImport(store, native, mode);
  return prepared.ok
    ? { ...prepared, diagnostics: deepFreeze([...notices]) }
    : prepared;
}

/** Total standard preflight: hostile or uncloneable input becomes diagnostics, never a throw. */
export function prepareStandardTokenStoreImport(
  store: TokenStore,
  input: unknown,
  mode: TokenStoreImportMode,
): PrepareTokenStoreImportResult {
  try {
    return prepareStandardTokenStoreImportUnsafe(store, input, mode);
  } catch {
    return {
      ok: false,
      diagnostics: deepFreeze([
        {
          code: 'malformed-value',
          path: [],
          message: 'Standard Token store input could not be read as inert data',
        },
      ]),
    };
  }
}
