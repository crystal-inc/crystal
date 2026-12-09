import { deepFreeze } from '@repo/shared';
import { TokenThemeStore } from './TokenThemeStore';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from './ungroupedThemes';
import type { TokenStore } from './TokenStore';
import type {
  MaterializedToken,
  TokenSetStatus,
  Token,
  TokenThemeGroup,
  TokenId,
  TokenImportPlan,
  TokenTheme,
  TokenSet,
} from './types';
import {
  isWellFormedUtf16,
  validateName,
  validateSetName,
  validateTokenPath,
} from './validation';
import { DEFAULT_BASE_FONT_SIZE } from './narrowing';
import { COMPILED_TOKEN_REGISTRY } from './registry';
import { isValidTokenValue } from './registryCompiler';
import type { TokenType, TokenValue } from './registryTypes';

export type TokenStoreImportMode = 'append' | 'replace';

export type TokenStoreDiagnosticCode =
  | 'unsupported-schema'
  | 'unknown-field'
  | 'missing-field'
  | 'invalid-id'
  | 'dangling-relation'
  | 'duplicate-ownership'
  | 'duplicate-path'
  | 'duplicate-order'
  | 'invalid-status'
  | 'unknown-type'
  | 'ambiguous-type'
  // Non-fatal notices. An import that carries these still succeeds; they say
  // what the importer did with a foreign type rather than failing over it.
  | 'retired-type'
  | 'converted-type'
  | 'malformed-value'
  | 'unsupported-value'
  | 'collision'
  | 'stale-source';

export interface TokenStoreDiagnostic {
  readonly code: TokenStoreDiagnosticCode;
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface PersistedToken {
  readonly id: string;
  readonly tokenSetId: string;
  readonly path: string;
  readonly type: TokenType;
  readonly value: TokenValue;
  readonly description?: string;
}

export interface PersistedTokenSet {
  readonly id: string;
  readonly name: string;
}

export interface PersistedTokenTheme {
  readonly id: string;
  readonly name: string;
  readonly themeGroupId: string;
  readonly tokenSetStatuses: Readonly<Record<string, TokenSetStatus>>;
}

export interface PersistedTokenThemeGroup {
  readonly id: string;
  readonly name: string;
  readonly themeIds: readonly string[];
}

export interface SerializedTokenStoreV1 {
  readonly kind: 'crystal-token-store';
  readonly schemaVersion: 1;
  readonly tokens: Readonly<Record<string, PersistedToken>>;
  readonly tokenSets: Readonly<Record<string, PersistedTokenSet>>;
  readonly themes: Readonly<Record<string, PersistedTokenTheme>>;
  readonly themeGroups: Readonly<Record<string, PersistedTokenThemeGroup>>;
  readonly activeThemes: Readonly<Record<string, string>>;
  readonly tokenSetOrder: readonly string[];
  readonly tokenSetStatuses: Readonly<Record<string, TokenSetStatus>>;
  readonly metadata?: {
    readonly baseFontSize: number;
  };
}

export interface PreparedTokenStoreImport {
  readonly mode: TokenStoreImportMode;
  readonly sourceVersion: number;
  /** Internal one-shot apply plan over the current runtime storage adapter. */
  readonly plan: TokenImportPlan;
}

export type PrepareTokenStoreImportResult =
  | {
      readonly ok: true;
      readonly value: PreparedTokenStoreImport;
      /**
       * Non-fatal notices — retired types skipped, foreign types converted.
       * Always present, frequently empty. An import that silently discarded a
       * Token would be indistinguishable from one that never saw it.
       */
      readonly diagnostics: readonly TokenStoreDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly TokenStoreDiagnostic[];
    };

export type ApplyPreparedTokenStoreImportResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly diagnostics: readonly TokenStoreDiagnostic[];
    };

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function statusRecord(
  entries: Iterable<readonly [string, TokenSetStatus]>,
): Record<string, TokenSetStatus> {
  return Object.fromEntries(
    [...entries].sort(([left], [right]) => compareStrings(left, right)),
  );
}

function persistedTokenTheme(tokenTheme: TokenTheme): PersistedTokenTheme {
  return {
    id: tokenTheme.id,
    name: tokenTheme.name,
    themeGroupId: tokenTheme.groupId,
    tokenSetStatuses: statusRecord(
      tokenTheme.sets.map(({ setId, status }) => [setId, status] as const),
    ),
  };
}

function persistedTokenThemeGroup(
  group: TokenThemeGroup,
): PersistedTokenThemeGroup {
  return {
    id: group.id,
    name: group.name,
    themeIds: [...group.themeIds],
  };
}

function persistedToken(token: MaterializedToken): PersistedToken {
  return {
    id: token.id,
    tokenSetId: token.setId,
    path: token.path,
    type: token.type,
    value: structuredClone(token.value),
    ...(token.description === undefined
      ? {}
      : { description: token.description }),
  };
}

/** Capture immutable inputs without enumerating token bodies or retaining the live store. */
export function captureTokenStoreForSerialization(store: TokenStore) {
  const themes = new TokenThemeStore(store);
  const tokenSetOrder = store.getSetOrder();
  return {
    sets: store.getSets(),
    tokenSetOrder,
    statuses: tokenSetOrder.map(
      (id) => [id, store.getManualTokenSetStatus(id)] as const,
    ),
    themes: themes.getTokenThemes(),
    groups: themes.getGroups(),
    active: themes.getActiveTokenThemes(),
    baseFontSize: store.getBaseFontSize(),
  };
}

export function serializeTokenStore(store: TokenStore): SerializedTokenStoreV1 {
  return serializeCapturedTokenStore(captureTokenStoreForSerialization(store));
}

export function serializeCapturedTokenStore(
  snapshot: ReturnType<typeof captureTokenStoreForSerialization>,
): SerializedTokenStoreV1 {
  const tokens: Record<string, PersistedToken> = Object.create(null);
  const tokenSets: Record<string, PersistedTokenSet> = Object.create(null);
  for (const tokenSetId of snapshot.tokenSetOrder) {
    const set = snapshot.sets.get(tokenSetId);
    if (!set) continue;
    tokenSets[tokenSetId] = { id: tokenSetId, name: set.name };
    for (const [tokenId, token] of [...set.tokens].sort(([left], [right]) =>
      compareStrings(left, right),
    )) {
      tokens[tokenId] = persistedToken(token);
    }
  }

  const themes: Record<string, PersistedTokenTheme> = Object.create(null);
  for (const [themeId, tokenTheme] of [...snapshot.themes].sort(
    ([left], [right]) => compareStrings(left, right),
  )) {
    themes[themeId] = persistedTokenTheme(tokenTheme);
  }
  const themeGroups: Record<string, PersistedTokenThemeGroup> =
    Object.create(null);
  for (const [groupId, group] of [...snapshot.groups].sort(([left], [right]) =>
    compareStrings(left, right),
  )) {
    themeGroups[groupId] = persistedTokenThemeGroup(group);
  }

  const { baseFontSize } = snapshot;
  return deepFreeze({
    kind: 'crystal-token-store',
    schemaVersion: 1,
    tokens,
    tokenSets,
    themes,
    themeGroups,
    activeThemes: Object.fromEntries(
      [...snapshot.active].sort(([left], [right]) =>
        compareStrings(left, right),
      ),
    ),
    tokenSetOrder: [...snapshot.tokenSetOrder],
    tokenSetStatuses: statusRecord(snapshot.statuses),
    ...(baseFontSize === DEFAULT_BASE_FONT_SIZE
      ? {}
      : { metadata: { baseFontSize } }),
  });
}

function unsupportedSchema(value: unknown): PrepareTokenStoreImportResult {
  const actual =
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Reflect.get(value, 'kind')
      : undefined;
  return {
    ok: false,
    diagnostics: [
      {
        code: 'unsupported-schema',
        path: ['kind'],
        message: `Expected crystal-token-store, received ${String(actual)}`,
      },
    ],
  };
}

export type MutableDiagnostic = {
  code: TokenStoreDiagnosticCode;
  path: (string | number)[];
  message: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function diagnostic(
  diagnostics: MutableDiagnostic[],
  code: TokenStoreDiagnosticCode,
  path: readonly (string | number)[],
  message: string,
): void {
  diagnostics.push({ code, path: [...path], message });
}

export function exactKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  required: ReadonlySet<string>,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      diagnostic(
        diagnostics,
        'unknown-field',
        [...path, key],
        `Unknown field '${key}'`,
      );
    }
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) {
      diagnostic(
        diagnostics,
        'missing-field',
        [...path, key],
        `Missing required field '${key}'`,
      );
    }
  }
}

function readRecord(
  value: unknown,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  diagnostic(diagnostics, 'malformed-value', path, 'Expected an object');
  return null;
}

export function readIdentity(
  value: unknown,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): string | null {
  if (typeof value === 'string' && value.length > 0 && isWellFormedUtf16(value))
    return value;
  diagnostic(
    diagnostics,
    'invalid-id',
    path,
    'Expected a non-empty, well-formed identity',
  );
  return null;
}

function readName(
  value: unknown,
  setName: boolean,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): string | null {
  const result = setName ? validateSetName(value) : validateName(value);
  if (result.ok) return value as string;
  diagnostic(diagnostics, 'malformed-value', path, result.reason);
  return null;
}

function readStatus(
  value: unknown,
  path: readonly (string | number)[],
  diagnostics: MutableDiagnostic[],
): TokenSetStatus | null {
  if (value === 'enabled' || value === 'reference-only' || value === 'disabled')
    return value;
  diagnostic(
    diagnostics,
    'invalid-status',
    path,
    `Invalid Token Set status '${String(value)}'`,
  );
  return null;
}

function existingTokenIds(store: TokenStore): Set<string> {
  const ids = new Set<string>();
  for (const set of store.getSets().values()) {
    for (const id of set.tokens.keys()) ids.add(id);
  }
  return ids;
}

function parseTokenStore(
  store: TokenStore,
  input: Record<string, unknown>,
  mode: TokenStoreImportMode,
): PrepareTokenStoreImportResult {
  const diagnostics: MutableDiagnostic[] = [];
  exactKeys(
    input,
    new Set([
      'kind',
      'schemaVersion',
      'tokens',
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
      'tokens',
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
    diagnostic(
      diagnostics,
      'unsupported-schema',
      ['schemaVersion'],
      `Unsupported Token store schema version '${String(input.schemaVersion)}'`,
    );
  }

  const tokenRecords = readRecord(input.tokens, ['tokens'], diagnostics) ?? {};
  const tokenSetRecords =
    readRecord(input.tokenSets, ['tokenSets'], diagnostics) ?? {};
  const tokenThemeRecords =
    readRecord(input.themes, ['themes'], diagnostics) ?? {};
  const groupRecords =
    readRecord(input.themeGroups, ['themeGroups'], diagnostics) ?? {};
  const activeRecords =
    readRecord(input.activeThemes, ['activeThemes'], diagnostics) ?? {};
  const statusRecords =
    readRecord(input.tokenSetStatuses, ['tokenSetStatuses'], diagnostics) ?? {};

  const tokenSetsById = new Map<string, TokenSet>();
  for (const [recordId, rawSet] of Object.entries(tokenSetRecords)) {
    const path = ['tokenSets', recordId] as const;
    const set = readRecord(rawSet, path, diagnostics);
    if (!set) continue;
    exactKeys(
      set,
      new Set(['id', 'name']),
      new Set(['id', 'name']),
      path,
      diagnostics,
    );
    const id = readIdentity(set.id, [...path, 'id'], diagnostics);
    const name = readName(set.name, true, [...path, 'name'], diagnostics);
    if (id !== null && id !== recordId) {
      diagnostic(
        diagnostics,
        'invalid-id',
        [...path, 'id'],
        'Token Set id must match its record key',
      );
    }
    if (!id || !name) continue;
    if (mode === 'append' && store.getSets().has(id)) {
      diagnostic(
        diagnostics,
        'collision',
        path,
        `Token Set '${id}' already exists`,
      );
    }
    tokenSetsById.set(id, { id, name, tokens: Object.create(null) });
  }

  const tokensBySet = new Map<string, Record<string, Token>>();
  const seenTokenIds =
    mode === 'append' ? existingTokenIds(store) : new Set<string>();
  const pathsBySet = new Map<string, Set<string>>();
  for (const [recordId, rawToken] of Object.entries(tokenRecords)) {
    const recordPath = ['tokens', recordId] as const;
    const token = readRecord(rawToken, recordPath, diagnostics);
    if (!token) continue;
    exactKeys(
      token,
      new Set(['id', 'tokenSetId', 'path', 'type', 'value', 'description']),
      new Set(['id', 'tokenSetId', 'path', 'type', 'value']),
      recordPath,
      diagnostics,
    );
    const id = readIdentity(token.id, [...recordPath, 'id'], diagnostics);
    const tokenSetId = readIdentity(
      token.tokenSetId,
      [...recordPath, 'tokenSetId'],
      diagnostics,
    );
    if (id !== null && id !== recordId) {
      diagnostic(
        diagnostics,
        'invalid-id',
        [...recordPath, 'id'],
        'Token id must match its record key',
      );
    }
    if (!id || !tokenSetId) continue;
    if (seenTokenIds.has(id)) {
      diagnostic(
        diagnostics,
        'collision',
        recordPath,
        `Token id '${id}' is not unique`,
      );
    }
    seenTokenIds.add(id);
    if (!tokenSetsById.has(tokenSetId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        [...recordPath, 'tokenSetId'],
        `Token Set '${tokenSetId}' does not exist`,
      );
    }
    const tokenPath = token.path;
    if (typeof tokenPath !== 'string') {
      diagnostic(
        diagnostics,
        'malformed-value',
        [...recordPath, 'path'],
        'Expected a string',
      );
      continue;
    }
    const pathValidation = validateTokenPath(tokenPath);
    if (!pathValidation.ok) {
      diagnostic(
        diagnostics,
        'malformed-value',
        [...recordPath, 'path'],
        pathValidation.reason,
      );
      continue;
    }
    const concreteType = typeof token.type === 'string' ? token.type : '';
    const definition = COMPILED_TOKEN_REGISTRY.byType.get(concreteType);
    if (!definition) {
      diagnostic(
        diagnostics,
        'unknown-type',
        [...recordPath, 'type'],
        `Unknown Token type '${String(token.type)}'`,
      );
      continue;
    }
    const candidateValue = structuredClone(token.value);
    if (
      !isValidTokenValue(
        definition,
        candidateValue,
        COMPILED_TOKEN_REGISTRY.byType,
      )
    ) {
      diagnostic(
        diagnostics,
        'malformed-value',
        [...recordPath, 'value'],
        `Value does not satisfy the '${definition.type}' registry schema`,
      );
      continue;
    }
    if (
      token.description !== undefined &&
      typeof token.description !== 'string'
    ) {
      diagnostic(
        diagnostics,
        'malformed-value',
        [...recordPath, 'description'],
        'Expected a string',
      );
      continue;
    }
    const setPaths = pathsBySet.get(tokenSetId) ?? new Set<string>();
    if (setPaths.has(tokenPath)) {
      diagnostic(
        diagnostics,
        'duplicate-path',
        [...recordPath, 'path'],
        `Token path '${tokenPath}' is duplicated in Set '${tokenSetId}'`,
      );
    }
    setPaths.add(tokenPath);
    pathsBySet.set(tokenSetId, setPaths);
    const values =
      tokensBySet.get(tokenSetId) ??
      (Object.create(null) as Record<string, Token>);
    values[id] = {
      id: id as TokenId,
      setId: tokenSetId,
      path: tokenPath,
      name: tokenPath,
      type: definition.type as TokenType,
      value: candidateValue,
      ...(token.description === undefined
        ? {}
        : { description: token.description }),
    };
    tokensBySet.set(tokenSetId, values);
  }

  const rawOrder = input.tokenSetOrder;
  const order: string[] = [];
  if (!Array.isArray(rawOrder)) {
    diagnostic(
      diagnostics,
      'malformed-value',
      ['tokenSetOrder'],
      'Expected an array',
    );
  } else {
    const seen = new Set<string>();
    rawOrder.forEach((candidate, index) => {
      const id = readIdentity(candidate, ['tokenSetOrder', index], diagnostics);
      if (!id) return;
      if (seen.has(id)) {
        diagnostic(
          diagnostics,
          'duplicate-order',
          ['tokenSetOrder', index],
          `Duplicate Set '${id}'`,
        );
      }
      seen.add(id);
      order.push(id);
      if (!tokenSetsById.has(id)) {
        diagnostic(
          diagnostics,
          'dangling-relation',
          ['tokenSetOrder', index],
          `Unknown Set '${id}'`,
        );
      }
    });
    for (const setId of tokenSetsById.keys()) {
      if (!seen.has(setId)) {
        diagnostic(
          diagnostics,
          'duplicate-order',
          ['tokenSetOrder'],
          `Set '${setId}' is missing from order`,
        );
      }
    }
  }

  const tokenSetStatuses = new Map<string, TokenSetStatus>();
  for (const [setId, rawStatus] of Object.entries(statusRecords)) {
    const status = readStatus(
      rawStatus,
      ['tokenSetStatuses', setId],
      diagnostics,
    );
    if (!tokenSetsById.has(setId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        ['tokenSetStatuses', setId],
        `Unknown Set '${setId}'`,
      );
    }
    if (status) tokenSetStatuses.set(setId, status);
  }
  for (const setId of tokenSetsById.keys()) {
    if (!Object.prototype.hasOwnProperty.call(statusRecords, setId)) {
      diagnostic(
        diagnostics,
        'missing-field',
        ['tokenSetStatuses', setId],
        'Missing Set status',
      );
    }
  }

  const groups = new Map<string, TokenThemeGroup>();
  const tokenThemeOwner = new Map<string, string>();
  for (const [recordId, rawGroup] of Object.entries(groupRecords)) {
    const path = ['themeGroups', recordId] as const;
    const group = readRecord(rawGroup, path, diagnostics);
    if (!group) continue;
    exactKeys(
      group,
      new Set(['id', 'name', 'themeIds']),
      new Set(['id', 'name', 'themeIds']),
      path,
      diagnostics,
    );
    const id = readIdentity(group.id, [...path, 'id'], diagnostics);
    const name = readName(group.name, false, [...path, 'name'], diagnostics);
    if (id !== null && id !== recordId) {
      diagnostic(
        diagnostics,
        'invalid-id',
        [...path, 'id'],
        'Theme Group id must match its record key',
      );
    }
    if (!Array.isArray(group.themeIds)) {
      diagnostic(
        diagnostics,
        'malformed-value',
        [...path, 'themeIds'],
        'Expected an array',
      );
      continue;
    }
    const themeIds: string[] = [];
    const local = new Set<string>();
    group.themeIds.forEach((candidate, index) => {
      const themeId = readIdentity(
        candidate,
        [...path, 'themeIds', index],
        diagnostics,
      );
      if (!themeId) return;
      if (local.has(themeId) || tokenThemeOwner.has(themeId)) {
        diagnostic(
          diagnostics,
          'duplicate-ownership',
          [...path, 'themeIds', index],
          `Theme '${themeId}' has duplicate ownership`,
        );
      }
      local.add(themeId);
      tokenThemeOwner.set(themeId, id ?? recordId);
      themeIds.push(themeId);
    });
    if (!id || !name) continue;
    if (
      mode === 'append' &&
      id !== UNGROUPED_TOKEN_THEME_GROUP_ID &&
      store.getTokenThemeGroups().has(id)
    ) {
      diagnostic(
        diagnostics,
        'collision',
        path,
        `Theme Group '${id}' already exists`,
      );
    }
    groups.set(id, { id, name, themeIds: themeIds });
  }

  const themes = new Map<string, TokenTheme>();
  for (const [recordId, rawTokenTheme] of Object.entries(tokenThemeRecords)) {
    const path = ['themes', recordId] as const;
    const tokenTheme = readRecord(rawTokenTheme, path, diagnostics);
    if (!tokenTheme) continue;
    exactKeys(
      tokenTheme,
      new Set(['id', 'name', 'themeGroupId', 'tokenSetStatuses']),
      new Set(['id', 'name', 'themeGroupId', 'tokenSetStatuses']),
      path,
      diagnostics,
    );
    const id = readIdentity(tokenTheme.id, [...path, 'id'], diagnostics);
    const name = readName(
      tokenTheme.name,
      false,
      [...path, 'name'],
      diagnostics,
    );
    const groupId = readIdentity(
      tokenTheme.themeGroupId,
      [...path, 'themeGroupId'],
      diagnostics,
    );
    if (id !== null && id !== recordId) {
      diagnostic(
        diagnostics,
        'invalid-id',
        [...path, 'id'],
        'Theme id must match its record key',
      );
    }
    if (groupId && !groups.has(groupId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        [...path, 'themeGroupId'],
        `Unknown Theme Group '${groupId}'`,
      );
    }
    if (id && tokenThemeOwner.get(id) !== groupId) {
      diagnostic(
        diagnostics,
        'duplicate-ownership',
        path,
        `Theme '${id}' ownership does not match its Group`,
      );
    }
    const configs = readRecord(
      tokenTheme.tokenSetStatuses,
      [...path, 'tokenSetStatuses'],
      diagnostics,
    );
    const selectedSets: Array<{ setId: string; status: TokenSetStatus }> = [];
    if (configs) {
      for (const [setId, rawStatus] of Object.entries(configs)) {
        const status = readStatus(
          rawStatus,
          [...path, 'tokenSetStatuses', setId],
          diagnostics,
        );
        if (
          !tokenSetsById.has(setId) &&
          !(mode === 'append' && store.getSets().has(setId))
        ) {
          diagnostic(
            diagnostics,
            'dangling-relation',
            [...path, 'tokenSetStatuses', setId],
            `Unknown Set '${setId}'`,
          );
        }
        if (status) selectedSets.push({ setId, status });
      }
    }
    if (!tokenThemeOwner.has(recordId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        path,
        `Theme '${recordId}' is orphaned`,
      );
    }
    if (!id || !name || !groupId) continue;
    if (mode === 'append' && store.getTokenThemes().has(id)) {
      diagnostic(
        diagnostics,
        'collision',
        path,
        `Theme '${id}' already exists`,
      );
    }
    if (
      mode === 'append' &&
      groupId === UNGROUPED_TOKEN_THEME_GROUP_ID &&
      [...store.getTokenThemes().values()].some(
        (existing) => existing.groupId === groupId && existing.name === name,
      )
    ) {
      diagnostic(
        diagnostics,
        'collision',
        [...path, 'name'],
        `Ungrouped Theme '${name}' already exists`,
      );
    }
    themes.set(id, { id, name, groupId, sets: selectedSets });
  }
  for (const [themeId] of tokenThemeOwner) {
    if (!themes.has(themeId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        ['themeGroups'],
        `Theme '${themeId}' does not exist`,
      );
    }
  }

  const activeThemes = new Map<string, string>(
    mode === 'append' ? store.getActiveTokenThemes() : [],
  );
  for (const [groupId, rawTokenThemeId] of Object.entries(activeRecords)) {
    const themeId = readIdentity(
      rawTokenThemeId,
      ['activeThemes', groupId],
      diagnostics,
    );
    const group = groups.get(groupId);
    if (!group) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        ['activeThemes', groupId],
        `Unknown Theme Group '${groupId}'`,
      );
    } else if (themeId && !group.themeIds.includes(themeId)) {
      diagnostic(
        diagnostics,
        'dangling-relation',
        ['activeThemes', groupId],
        `Theme '${themeId}' is not owned by Group '${groupId}'`,
      );
    }
    if (mode === 'append' && activeThemes.has(groupId)) {
      // Ungrouped themes share one switching slot across documents. Keep the
      // destination's selection when merging independently authored themes.
      if (groupId === UNGROUPED_TOKEN_THEME_GROUP_ID) continue;
      diagnostic(
        diagnostics,
        'collision',
        ['activeThemes', groupId],
        `Active Theme for '${groupId}' already exists`,
      );
    }
    if (themeId) activeThemes.set(groupId, themeId);
  }

  let baseFontSize =
    mode === 'append' ? store.getBaseFontSize() : DEFAULT_BASE_FONT_SIZE;
  if (input.metadata !== undefined) {
    const metadata = readRecord(input.metadata, ['metadata'], diagnostics);
    if (metadata) {
      exactKeys(
        metadata,
        new Set(['baseFontSize']),
        new Set(['baseFontSize']),
        ['metadata'],
        diagnostics,
      );
      if (
        typeof metadata.baseFontSize !== 'number' ||
        !Number.isFinite(metadata.baseFontSize) ||
        metadata.baseFontSize <= 0
      ) {
        diagnostic(
          diagnostics,
          'malformed-value',
          ['metadata', 'baseFontSize'],
          'Expected a positive finite number',
        );
      } else {
        baseFontSize = metadata.baseFontSize;
      }
    }
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics: deepFreeze(diagnostics) };
  }

  const sets = order.map((setId) => ({
    ...tokenSetsById.get(setId)!,
    tokens: tokensBySet.get(setId) ?? Object.create(null),
  }));
  const plannedStatuses = new Map<string, TokenSetStatus>();
  if (mode === 'append') {
    for (const setId of store.getSetOrder())
      plannedStatuses.set(setId, store.getManualTokenSetStatus(setId));
  }
  for (const [setId, status] of tokenSetStatuses)
    plannedStatuses.set(setId, status);
  return {
    ok: true,
    diagnostics: [],
    value: deepFreeze({
      mode,
      sourceVersion: store.getStoreVersion(),
      plan: {
        sets,
        themes: [...themes.values()],
        themeGroups: [...groups.values()],
        activeThemes,
        setStatuses: plannedStatuses,
        baseFontSize,
      },
    }),
  };
}

/** Pure import preflight. No store mutation occurs until its prepared plan is committed. */
export function prepareTokenStoreImport(
  store: TokenStore,
  input: unknown,
  mode: TokenStoreImportMode,
): PrepareTokenStoreImportResult {
  try {
    if (!isRecord(input) || input.kind !== 'crystal-token-store') {
      return unsupportedSchema(input);
    }
    return parseTokenStore(store, input, mode);
  } catch {
    return {
      ok: false,
      diagnostics: deepFreeze([
        {
          code: 'malformed-value',
          path: [],
          message: 'Token store input could not be read as inert data',
        },
      ]),
    };
  }
}

/** Commit one fully prepared import without re-parsing or branching during writes. */
export function applyPreparedTokenStoreImport(
  store: TokenStore,
  prepared: PreparedTokenStoreImport,
): ApplyPreparedTokenStoreImportResult {
  if (store.getStoreVersion() !== prepared.sourceVersion) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'stale-source',
          path: [],
          message: 'Token store changed after import preflight',
        },
      ],
    };
  }
  if (prepared.mode === 'replace') store.replaceWithImportPlan(prepared.plan);
  else store.applyImportPlan(prepared.plan);
  return { ok: true };
}
