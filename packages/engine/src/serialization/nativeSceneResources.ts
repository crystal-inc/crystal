import { validateProgramDefinition, type ProgramDefinition } from '@repo/paint';
import type { Token } from '../tokens/types';
import { collectReferencedPaths } from '../tokens/usage';
import {
  isResolved,
  resolveFromContext,
  type TokenResolutionMemo,
} from '../tokens/resolution';
import {
  assertCanonicalJsonValue,
  canonicalJsonByteLength,
  canonicalJsonStringify,
  cloneCanonicalJson,
  deepFreeze,
  hashCanonicalJsonValue,
  isCanonicalByteArray,
  sha256Async,
} from '@repo/shared';
import type { NativeSceneReadonly } from './nativeSceneSnapshotTypes';
import { validateToken } from './nativeSceneTokenValidation';
import { assertNativeSceneLimit } from './nativeSceneLimitValidation';

export const NATIVE_SCENE_RESOURCE_LIMITS = {
  maxFonts: 128,
  maxImages: 512,
  maxPrograms: 256,
  maxTokenSets: 256,
  maxTokenThemes: 256,
  maxTokenThemeGroups: 128,
  maxActiveTokenThemes: 128,
  maxTokensPerSet: 10_000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxBundleBytes: 128 * 1024 * 1024,
  maxImageDimension: 32_768,
  maxImagePixels: 100_000_000,
  maxCanonicalJsonBytes: 256 * 1024 * 1024,
} as const;

export interface NativeSceneResourceDecodeOptions {
  readonly maxBinaryResourceCount?: number;
  readonly maxBinaryResourceBytes?: number;
  readonly onLimitExceeded?: (
    details: NativeSceneResourceDecodeLimitDetails,
  ) => never;
}

export interface NativeSceneResourceDecodeLimitDetails {
  readonly limit: 'binary-resource-count' | 'binary-resource-bytes';
  readonly actual: number;
  readonly maximum: number;
}

export class NativeSceneResourceDecodeLimitError extends Error {
  readonly limit: NativeSceneResourceDecodeLimitDetails['limit'];
  readonly actual: number;
  readonly maximum: number;

  constructor(
    limit: NativeSceneResourceDecodeLimitError['limit'],
    actual: number,
    maximum: number,
  ) {
    super(`Native scene ${limit} limit exceeded`);
    this.name = 'NativeSceneResourceDecodeLimitError';
    this.limit = limit;
    this.actual = actual;
    this.maximum = maximum;
  }
}

export interface NativeSceneFontResourceV1 {
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
  /** Stable identity of one physical Unicode-subset face within the tuple. */
  readonly subsetTag?: string;
  readonly isFallback?: boolean;
  /** Exact resource bytes represented as JSON byte values (0..255). */
  readonly bytes: readonly number[];
  readonly contentHash: string;
}

export interface NativeSceneImageResourceV1 {
  readonly id: string;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly width: number;
  readonly height: number;
  /** Exact resource bytes represented as JSON byte values (0..255). */
  readonly bytes: readonly number[];
  readonly contentHash: string;
}

export interface NativeSceneTokenSetResourceV2 {
  readonly id: string;
  readonly name: string;
  readonly tokens: Readonly<Record<string, NativeSceneReadonly<Token>>>;
  readonly contentHash: string;
}

export interface NativeSceneTokenThemeResourceV2 {
  readonly id: string;
  readonly name: string;
  readonly themeGroupId: string;
  readonly tokenSetStatuses: readonly {
    readonly tokenSetId: string;
    readonly status: 'enabled' | 'reference-only' | 'disabled';
  }[];
  readonly contentHash: string;
}

export interface NativeSceneTokenThemeGroupResourceV2 {
  readonly id: string;
  readonly name: string;
  readonly themeIds: readonly string[];
  readonly contentHash: string;
}

export interface NativeSceneActiveTokenThemeResourceV2 {
  readonly themeGroupId: string;
  readonly themeId: string;
  readonly contentHash: string;
}

/**
 * A program definition (SkSL source + input specs) a fill or effect refers to by
 * id. Plain JSON, so unlike fonts and images it carries no byte payload.
 */
export type NativeSceneProgramResourceV1 =
  NativeSceneReadonly<ProgramDefinition> & {
    readonly contentHash: string;
  };

export interface NativeSceneResourceBundleV2 {
  readonly schemaVersion: 2;
  readonly fonts: readonly NativeSceneFontResourceV1[];
  readonly images: readonly NativeSceneImageResourceV1[];
  readonly tokenSets: readonly NativeSceneTokenSetResourceV2[];
  readonly tokenSetOrder: readonly string[];
  readonly tokenSetStatuses: Readonly<
    Record<string, 'enabled' | 'reference-only' | 'disabled'>
  >;
  readonly themes: readonly NativeSceneTokenThemeResourceV2[];
  readonly themeGroups: readonly NativeSceneTokenThemeGroupResourceV2[];
  readonly activeThemes: readonly NativeSceneActiveTokenThemeResourceV2[];
  /**
   * Absent (never an empty array) when no program is carried, so a bundle
   * without programs is byte- and hash-identical to one written before programs
   * existed. Present only when a fill or effect refers to a program.
   */
  readonly programs?: readonly NativeSceneProgramResourceV1[];
}

export type NativeSceneResourceMetadataV2 = Omit<
  NativeSceneResourceBundleV2,
  'schemaVersion' | 'fonts' | 'images'
>;

type WithoutHash<T> = Omit<T, 'contentHash'> & {
  readonly contentHash?: string;
};
export interface NativeSceneResourceBundleInputV2 {
  readonly schemaVersion: 2;
  readonly fonts: readonly WithoutHash<NativeSceneFontResourceV1>[];
  readonly images: readonly WithoutHash<NativeSceneImageResourceV1>[];
  readonly tokenSets: readonly WithoutHash<NativeSceneTokenSetResourceV2>[];
  readonly tokenSetOrder?: readonly string[];
  readonly tokenSetStatuses?: Readonly<
    Record<string, 'enabled' | 'reference-only' | 'disabled'>
  >;
  readonly themes: readonly WithoutHash<NativeSceneTokenThemeResourceV2>[];
  readonly themeGroups: readonly WithoutHash<NativeSceneTokenThemeGroupResourceV2>[];
  readonly activeThemes: readonly WithoutHash<NativeSceneActiveTokenThemeResourceV2>[];
  readonly programs?: readonly WithoutHash<NativeSceneProgramResourceV1>[];
}

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const REQUIRED_BUNDLE_KEYS = new Set([
  'schemaVersion',
  'fonts',
  'images',
  'tokenSets',
  'tokenSetOrder',
  'tokenSetStatuses',
  'themes',
  'themeGroups',
  'activeThemes',
]);
const BUNDLE_KEYS = new Set([...REQUIRED_BUNDLE_KEYS, 'programs']);
const RESOURCE_METADATA_KEYS = new Set([
  'tokenSets',
  'tokenSetOrder',
  'tokenSetStatuses',
  'themes',
  'themeGroups',
  'activeThemes',
]);
const FONT_PAYLOAD_KEYS = new Set(['id', 'family', 'weight', 'style', 'bytes']);
const IMAGE_PAYLOAD_KEYS = new Set([
  'id',
  'mimeType',
  'width',
  'height',
  'bytes',
]);
const SET_PAYLOAD_KEYS = new Set(['id', 'name', 'tokens']);
const MODE_PAYLOAD_KEYS = new Set([
  'id',
  'name',
  'themeGroupId',
  'tokenSetStatuses',
]);
const COLLECTION_PAYLOAD_KEYS = new Set(['id', 'name', 'themeIds']);
const ACTIVE_PAYLOAD_KEYS = new Set(['themeGroupId', 'themeId']);
const PROGRAM_PAYLOAD_KEYS = new Set([
  'id',
  'name',
  'role',
  'source',
  'inputs',
]);
const PROGRAM_OPTIONAL_KEYS = ['pass', 'bleed'] as const;

function object(
  value: unknown,
  label: string,
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object`);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value))
    if (!keys.has(key))
      throw new Error(`${label} contains unknown field "${key}"`);
  for (const key of keys)
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
}

function allowedKeys(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!keys.has(key))
      throw new Error(`${label} contains unknown field "${key}"`);
  }
}

function string(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`${label} must be a non-empty string`);
}

function integer(
  value: unknown,
  label: string,
  min: number,
  max: number,
): asserts value is number {
  if (
    !Number.isInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  ) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`);
  }
}

function bytes(value: unknown, label: string): asserts value is number[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be a byte array`);
  if (value.length === 0) throw new Error(`${label} must not be empty`);
  assertNativeSceneLimit(
    value.length,
    NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
    `${label} per-entry byte bound`,
  );
  if (isCanonicalByteArray(value)) return;
  value.forEach((item, index) =>
    integer(item, `${label}[${index}] byte`, 0, 255),
  );
}

function assertSortedUnique<T>(
  values: readonly T[],
  key: (value: T) => string,
  label: string,
): void {
  let previous: string | undefined;
  for (const value of values) {
    const current = key(value);
    if (previous === current)
      throw new Error(`Duplicate ${label} id "${current}"`);
    if (
      previous !== undefined &&
      compareCanonicalStrings(previous, current) > 0
    )
      throw new Error(`${label} entries are not canonically ordered`);
    previous = current;
  }
}

function payloadWithoutHash(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value))
    if (key !== 'contentHash') payload[key] = item;
  return payload;
}

function normalizedResourcePayload(
  kind: NativeSceneResourceEntryKind,
  value: Record<string, unknown>,
): Record<string, unknown> {
  const payload = payloadWithoutHash(value);
  if (kind === 'font' && payload.isFallback === false) {
    delete payload.isFallback;
  }
  return payload;
}

export type NativeSceneResourceEntryKind =
  | 'font'
  | 'image'
  | 'token-set'
  | 'theme'
  | 'theme-group'
  | 'active-theme'
  | 'program';

function resourceEntryPayloadKeys(
  kind: NativeSceneResourceEntryKind,
): ReadonlySet<string> {
  switch (kind) {
    case 'font':
      return FONT_PAYLOAD_KEYS;
    case 'image':
      return IMAGE_PAYLOAD_KEYS;
    case 'token-set':
      return SET_PAYLOAD_KEYS;
    case 'theme':
      return MODE_PAYLOAD_KEYS;
    case 'theme-group':
      return COLLECTION_PAYLOAD_KEYS;
    case 'active-theme':
      return ACTIVE_PAYLOAD_KEYS;
    case 'program':
      return PROGRAM_PAYLOAD_KEYS;
    default:
      throw new Error(`Unknown native scene resource entry kind "${kind}"`);
  }
}

function validateResourceEntryShape(
  kind: NativeSceneResourceEntryKind,
  entry: Record<string, unknown>,
  label: string,
  requireHash: boolean,
  checkBytes: (value: unknown, label: string) => void = bytes,
): void {
  const payloadKeys = resourceEntryPayloadKeys(kind);
  const allowed = new Set([
    ...payloadKeys,
    'contentHash',
    ...(kind === 'font' ? ['subsetTag', 'isFallback'] : []),
    ...(kind === 'program' ? PROGRAM_OPTIONAL_KEYS : []),
  ]);
  if (requireHash) {
    allowedKeys(entry, allowed, label);
    for (const key of [...payloadKeys, 'contentHash'])
      if (!(key in entry)) throw new Error(`${label}.${key} is required`);
  } else {
    allowedKeys(entry, allowed, label);
    for (const key of payloadKeys)
      if (!(key in entry)) throw new Error(`${label}.${key} is required`);
  }

  switch (kind) {
    case 'font':
      string(entry.id, `${label}.id`);
      string(entry.family, `${label}.family`);
      integer(entry.weight, `${label}.weight`, 1, 1000);
      if (entry.style !== 'normal' && entry.style !== 'italic')
        throw new Error(`${label}.style is unsupported`);
      if ('subsetTag' in entry) string(entry.subsetTag, `${label}.subsetTag`);
      if ('isFallback' in entry && typeof entry.isFallback !== 'boolean')
        throw new Error(`${label}.isFallback must be a boolean`);
      checkBytes(entry.bytes, `${label}.bytes`);
      break;
    case 'image':
      string(entry.id, `${label}.id`);
      if (
        !['image/png', 'image/jpeg', 'image/webp'].includes(
          entry.mimeType as string,
        )
      )
        throw new Error(`${label}.mimeType is unsupported`);
      integer(
        entry.width,
        `${label}.width`,
        1,
        NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
      );
      integer(
        entry.height,
        `${label}.height`,
        1,
        NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
      );
      if (
        (entry.width as number) * (entry.height as number) >
        NATIVE_SCENE_RESOURCE_LIMITS.maxImagePixels
      )
        throw new Error(`${label} exceeds the image pixel bound`);
      checkBytes(entry.bytes, `${label}.bytes`);
      break;
    case 'token-set':
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      object(entry.tokens, `${label}.tokens`);
      if (
        Object.keys(entry.tokens).length >
        NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet
      )
        throw new Error(`${label} has too many tokens`);
      for (const [path, token] of Object.entries(entry.tokens)) {
        string(path, `${label}.tokens path`);
        validateToken(token, `${label}.tokens.${path}`);
      }
      break;
    case 'theme': {
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      string(entry.themeGroupId, `${label}.themeGroupId`);
      if (!Array.isArray(entry.tokenSetStatuses))
        throw new Error(`${label}.tokenSetStatuses must be an array`);
      if (
        entry.tokenSetStatuses.length >
        NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets
      )
        throw new Error(`${label}.tokenSetStatuses has too many entries`);
      const selectedSetIds = new Set<string>();
      entry.tokenSetStatuses.forEach((selected, selectedIndex) => {
        const selectedLabel = `${label}.tokenSetStatuses[${selectedIndex}]`;
        object(selected, selectedLabel);
        exactKeys(selected, new Set(['tokenSetId', 'status']), selectedLabel);
        string(selected.tokenSetId, `${selectedLabel}.tokenSetId`);
        if (selectedSetIds.has(selected.tokenSetId))
          throw new Error(
            `${label}.tokenSetStatuses has duplicate Set "${selected.tokenSetId}"`,
          );
        selectedSetIds.add(selected.tokenSetId);
        if (
          !['enabled', 'reference-only', 'disabled'].includes(
            selected.status as string,
          )
        )
          throw new Error(`${selectedLabel}.status is invalid`);
      });
      break;
    }
    case 'theme-group': {
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      if (!Array.isArray(entry.themeIds))
        throw new Error(`${label}.themeIds must be an array`);
      if (entry.themeIds.length > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes)
        throw new Error(`${label}.themeIds has too many entries`);
      const themeIds = new Set<string>();
      entry.themeIds.forEach((themeId, modeIndex) => {
        string(themeId, `${label}.themeIds[${modeIndex}]`);
        if (themeIds.has(themeId))
          throw new Error(`${label}.themeIds has duplicate Theme "${themeId}"`);
        themeIds.add(themeId);
      });
      break;
    }
    case 'active-theme':
      string(entry.themeGroupId, `${label}.themeGroupId`);
      string(entry.themeId, `${label}.themeId`);
      break;
    case 'program': {
      const result = validateProgramDefinition(payloadWithoutHash(entry));
      if (!result.ok)
        throw new Error(
          `${label} is not a valid program: ${result.errors.join('; ')}`,
        );
      break;
    }
  }
}

// Owner: the codec-owned immutable byte leaf. Metadata changes replace the one
// retained digest slot; weak keys release with the bytes, without global history.
const binaryEntryHashes = new WeakMap<
  object,
  {
    readonly metadata: string;
    readonly hash: string;
  }
>();

/** Prepare a codec-owned binary entry's canonical digest without hashing on the caller's thread. */
export async function prepareNativeSceneBinaryResourceHash(
  kind: 'font' | 'image',
  entry:
    | Omit<NativeSceneFontResourceV1, 'contentHash'>
    | Omit<NativeSceneImageResourceV1, 'contentHash'>,
): Promise<void> {
  const payload = normalizedResourcePayload(
    kind,
    entry as Record<string, unknown>,
  );
  const { bytes, ...metadataPayload } = payload;
  if (
    !Array.isArray(bytes) ||
    !isCanonicalByteArray(bytes) ||
    !globalThis.crypto?.subtle
  )
    return;
  const metadata = canonicalJsonStringify({ kind, payload: metadataPayload });
  if (binaryEntryHashes.get(bytes)?.metadata === metadata) return;
  const text = canonicalJsonStringify({ kind, payload });
  const hash = `sha256:${await sha256Async(new TextEncoder().encode(text))}`;
  binaryEntryHashes.set(bytes, { metadata, hash });
}

/** Hash private renderer bytes in the same canonical JSON field order as the wire codec.
 * Each chunk becomes one short ASCII string. No indexed JS property is created per byte. */
export async function describeNativeSceneBinaryBytes(
  kind: 'font' | 'image',
  metadata:
    | Omit<NativeSceneFontResourceV1, 'contentHash' | 'bytes'>
    | Omit<NativeSceneImageResourceV1, 'contentHash' | 'bytes'>,
  binary: Uint8Array,
): Promise<{ contentHash: string; canonicalEntryBytes: number }> {
  assertCanonicalJsonValue(metadata, 'resource metadata');
  const payload = normalizedResourcePayload(kind, {
    ...metadata,
    bytes: binary,
  });
  validateResourceEntryShape(
    kind,
    payload,
    'resource entry',
    false,
    (value, label) => {
      if (!(value instanceof Uint8Array) || !value.length)
        throw new Error(`${label} must contain bytes`);
      assertNativeSceneLimit(
        value.length,
        NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        label,
      );
    },
  );
  const chunks: string[] = [];
  for (let offset = 0; offset < binary.length; offset += 4096) {
    chunks.push(binary.subarray(offset, offset + 4096).join(','));
  }
  const encodedBytes = chunks.join(',');
  const fields = Object.keys(payload)
    .sort()
    .map((key) => {
      const value =
        key === 'bytes'
          ? `[${encodedBytes}]`
          : canonicalJsonStringify(payload[key]);
      return `${JSON.stringify(key)}:${value}`;
    });
  const text = `{"kind":${JSON.stringify(kind)},"payload":{${fields.join(',')}}}`;
  const contentHash = `sha256:${await sha256Async(new TextEncoder().encode(text))}`;
  // The byte-list contents are ASCII. The codec counts the rest of the wire
  // entry, including its brackets, escaped metadata and the stored digest.
  const canonicalEntryBytes =
    canonicalJsonByteLength({ ...payload, bytes: [], contentHash }) +
    encodedBytes.length;
  return { contentHash, canonicalEntryBytes };
}

function computeNativeSceneResourceEntryHash(
  kind: NativeSceneResourceEntryKind,
  entry: Record<string, unknown>,
): string {
  const payload = normalizedResourcePayload(kind, entry);
  const binary = payload.bytes;
  if ((kind !== 'font' && kind !== 'image') || !isCanonicalByteArray(binary))
    return hashCanonicalJsonValue({ kind, payload });
  const { bytes: _bytes, ...metadataPayload } = payload;
  const metadata = canonicalJsonStringify({ kind, payload: metadataPayload });
  const previous = binaryEntryHashes.get(binary as object);
  if (previous?.metadata === metadata) return previous.hash;
  const hash = hashCanonicalJsonValue({ kind, payload });
  binaryEntryHashes.set(binary as object, { metadata, hash });
  return hash;
}

function validateResourceEntryHash(
  kind: NativeSceneResourceEntryKind,
  entry: Record<string, unknown>,
  label: string,
  required: boolean,
): string {
  const expected = computeNativeSceneResourceEntryHash(kind, entry);
  if (!Object.hasOwn(entry, 'contentHash')) {
    if (required) throw new Error(`${label}.contentHash is required`);
    return expected;
  }
  if (
    typeof entry.contentHash !== 'string' ||
    !HASH_PATTERN.test(entry.contentHash)
  )
    throw new Error(`${label} has an invalid content hash`);
  if (entry.contentHash !== expected)
    throw new Error(`${label} content hash mismatch`);
  return expected;
}

export function hashNativeSceneResourceEntry(
  kind: NativeSceneResourceEntryKind,
  entry: object,
): string {
  resourceEntryPayloadKeys(kind);
  assertCanonicalJsonValue(entry, 'resource entry');
  object(entry, 'resource entry');
  validateResourceEntryShape(kind, entry, 'resource entry', false);
  return validateResourceEntryHash(kind, entry, 'resource entry', false);
}

function withHash<T extends object>(
  kind: NativeSceneResourceEntryKind,
  value: T,
): T & { contentHash: string } {
  const payload = cloneCanonicalJson(
    normalizedResourcePayload(kind, value as Record<string, unknown>),
  ) as T;
  return {
    ...payload,
    contentHash: hashNativeSceneResourceEntry(kind, payload),
  };
}

export function createNativeSceneResourceBundle(
  input: NativeSceneResourceBundleInputV2,
): NativeSceneResourceBundleV2 {
  assertCanonicalJsonValue(input, 'resource bundle input');
  object(input, 'resource bundle input');
  allowedKeys(input, BUNDLE_KEYS, 'resource bundle input');
  for (const key of [
    'schemaVersion',
    'fonts',
    'images',
    'tokenSets',
    'themes',
    'themeGroups',
    'activeThemes',
  ] as const) {
    if (!(key in input))
      throw new Error(`resource bundle input.${key} is required`);
  }
  if (input.schemaVersion !== 2) {
    throw new Error('Unsupported native scene resource bundle schemaVersion');
  }
  for (const key of [
    'fonts',
    'images',
    'tokenSets',
    'themes',
    'themeGroups',
    'activeThemes',
    'programs',
  ] as const) {
    if (key === 'programs' && input[key] === undefined) continue;
    if (!Array.isArray(input[key]))
      throw new Error(`resource bundle input.${key} must be an array`);
  }
  const created = {
    schemaVersion: 2 as const,
    fonts: input.fonts.map((entry) => withHash('font', entry)).sort(byId),
    images: input.images.map((entry) => withHash('image', entry)).sort(byId),
    tokenSets: input.tokenSets
      .map((entry) => withHash('token-set', entry))
      .sort(byId),
    tokenSetOrder: [
      ...(input.tokenSetOrder ?? input.tokenSets.map(({ id }) => id)),
    ],
    tokenSetStatuses: Object.fromEntries(
      input.tokenSetStatuses === undefined
        ? input.tokenSets.map(({ id }) => [id, 'enabled'] as const)
        : Object.entries(input.tokenSetStatuses),
    ),
    themes: input.themes.map((entry) => withHash('theme', entry)).sort(byId),
    themeGroups: input.themeGroups
      .map((entry) => withHash('theme-group', entry))
      .sort(byId),
    activeThemes: input.activeThemes
      .map((entry) => withHash('active-theme', entry))
      .sort((a, b) => compareCanonicalStrings(a.themeGroupId, b.themeGroupId)),
    ...(input.programs === undefined || input.programs.length === 0
      ? {}
      : {
          programs: input.programs
            .map((entry) => withHash('program', entry))
            .sort(byId),
        }),
  };
  return decodeNativeSceneResourceBundle(created);
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return compareCanonicalStrings(a.id, b.id);
}

function compareCanonicalStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Only this codec can certify an owner, after defensive cloning, complete
// validation and recursive freezing. Weak keys keep the lifetime tied to callers.
const verifiedResourceBundles = new WeakSet<object>();
const verifiedResourceHashes = new WeakMap<object, string>();

export function decodeNativeSceneResourceBundle(
  candidate: unknown,
  options: NativeSceneResourceDecodeOptions = {},
): NativeSceneResourceBundleV2 {
  const validateOptionalLimit = (
    value: number | undefined,
    label: string,
  ): number | undefined => {
    if (value === undefined) return undefined;
    if (!Number.isSafeInteger(value) || value < 0)
      throw new Error(`${label} must be a non-negative safe integer`);
    return value;
  };
  const maxBinaryResourceCount = validateOptionalLimit(
    options.maxBinaryResourceCount,
    'maxBinaryResourceCount',
  );
  const maxBinaryResourceBytes = validateOptionalLimit(
    options.maxBinaryResourceBytes,
    'maxBinaryResourceBytes',
  );
  if (
    options.onLimitExceeded !== undefined &&
    typeof options.onLimitExceeded !== 'function'
  ) {
    throw new Error('onLimitExceeded must be a function');
  }
  const throwDecodeLimit = (
    limit: NativeSceneResourceDecodeLimitDetails['limit'],
    actual: number,
    maximum: number,
  ): never => {
    const details = Object.freeze({ limit, actual, maximum });
    if (options.onLimitExceeded) {
      options.onLimitExceeded(details);
      throw new Error('onLimitExceeded must throw');
    }
    throw new NativeSceneResourceDecodeLimitError(limit, actual, maximum);
  };
  // Certification owns a defensively copied, deeply frozen value. New caller
  // limits still apply, but inspect resource lengths instead of re-reading bytes.
  if (
    candidate !== null &&
    typeof candidate === 'object' &&
    verifiedResourceBundles.has(candidate)
  ) {
    const owned = candidate as NativeSceneResourceBundleV2;
    let count = 0;
    let bytes = 0;
    for (const entries of [owned.fonts, owned.images]) {
      count += entries.length;
      if (
        maxBinaryResourceCount !== undefined &&
        count > maxBinaryResourceCount
      )
        throwDecodeLimit(
          'binary-resource-count',
          count,
          maxBinaryResourceCount,
        );
      for (const entry of entries) {
        bytes += entry.bytes.length;
        if (
          maxBinaryResourceBytes !== undefined &&
          bytes > maxBinaryResourceBytes
        )
          throwDecodeLimit(
            'binary-resource-bytes',
            bytes,
            maxBinaryResourceBytes,
          );
      }
    }
    return owned;
  }
  let observedBinaryResourceCount = 0;
  let observedBinaryResourceBytes = 0;
  const topLevelArrayLimits = new Map<string, number>([
    ['resource bundle.fonts', NATIVE_SCENE_RESOURCE_LIMITS.maxFonts],
    ['resource bundle.images', NATIVE_SCENE_RESOURCE_LIMITS.maxImages],
    ['resource bundle.tokenSets', NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets],
    [
      'resource bundle.tokenSetOrder',
      NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets,
    ],
    ['resource bundle.themes', NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes],
    [
      'resource bundle.themeGroups',
      NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemeGroups,
    ],
    [
      'resource bundle.activeThemes',
      NATIVE_SCENE_RESOURCE_LIMITS.maxActiveTokenThemes,
    ],
    ['resource bundle.programs', NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms],
  ]);
  const input = cloneCanonicalJson(candidate, {
    label: 'resource bundle',
    maxBytes: NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes,
    beforeArrayAllocation: ({ path, length }) => {
      const topLevelMaximum = topLevelArrayLimits.get(path);
      if (topLevelMaximum !== undefined) {
        assertNativeSceneLimit(length, topLevelMaximum, `${path} count`);
      }
      if (
        path === 'resource bundle.fonts' ||
        path === 'resource bundle.images'
      ) {
        observedBinaryResourceCount += length;
        if (
          maxBinaryResourceCount !== undefined &&
          observedBinaryResourceCount > maxBinaryResourceCount
        ) {
          throwDecodeLimit(
            'binary-resource-count',
            observedBinaryResourceCount,
            maxBinaryResourceCount,
          );
        }
      }
      if (
        /^resource bundle\.(?:fonts|images)\[(?:0|[1-9]\d*)\]\.bytes$/.test(
          path,
        )
      ) {
        assertNativeSceneLimit(
          length,
          NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
          `${path} byte bound`,
        );
        observedBinaryResourceBytes += length;
        assertNativeSceneLimit(
          observedBinaryResourceBytes,
          NATIVE_SCENE_RESOURCE_LIMITS.maxBundleBytes,
          'Resource bundle total byte bound',
        );
        if (
          maxBinaryResourceBytes !== undefined &&
          observedBinaryResourceBytes > maxBinaryResourceBytes
        ) {
          throwDecodeLimit(
            'binary-resource-bytes',
            observedBinaryResourceBytes,
            maxBinaryResourceBytes,
          );
        }
      }
      if (
        /^resource bundle\.themes\[(?:0|[1-9]\d*)\]\.tokenSetStatuses$/.test(
          path,
        )
      ) {
        assertNativeSceneLimit(
          length,
          NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets,
          `${path} count`,
        );
      }
      if (
        /^resource bundle\.themeGroups\[(?:0|[1-9]\d*)\]\.themeIds$/.test(path)
      ) {
        assertNativeSceneLimit(
          length,
          NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes,
          `${path} count`,
        );
      }
    },
    beforeObjectAllocation: ({ path, keyCount }) => {
      if (path === 'resource bundle.tokenSetStatuses') {
        assertNativeSceneLimit(
          keyCount,
          NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets,
          `${path} count`,
        );
      }
      if (/^resource bundle\.tokenSets\[(?:0|[1-9]\d*)\]\.tokens$/.test(path)) {
        assertNativeSceneLimit(
          keyCount,
          NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet,
          `${path} count`,
        );
      }
    },
  });
  object(input, 'resource bundle');
  allowedKeys(input, BUNDLE_KEYS, 'resource bundle');
  for (const key of REQUIRED_BUNDLE_KEYS)
    if (!(key in input)) throw new Error(`resource bundle.${key} is required`);
  if (input.schemaVersion !== 2)
    throw new Error('Unsupported native scene resource bundle schemaVersion');
  const arrays = [
    'fonts',
    'images',
    'tokenSets',
    'themes',
    'themeGroups',
    'activeThemes',
  ] as const;
  for (const key of arrays)
    if (!Array.isArray(input[key]))
      throw new Error(`resource bundle.${key} must be an array`);

  const fonts = input.fonts as unknown[];
  const images = input.images as unknown[];
  const tokenSets = input.tokenSets as unknown[];
  const themes = input.themes as unknown[];
  const themeGroups = input.themeGroups as unknown[];
  const activeThemes = input.activeThemes as unknown[];
  if (input.programs !== undefined) {
    if (!Array.isArray(input.programs))
      throw new Error('resource bundle.programs must be an array');
    if (input.programs.length === 0)
      throw new Error('resource bundle.programs must be omitted when empty');
  }
  const programs = (input.programs ?? []) as unknown[];

  if (fonts.length > NATIVE_SCENE_RESOURCE_LIMITS.maxFonts)
    throw new Error('Too many font resources');
  if (images.length > NATIVE_SCENE_RESOURCE_LIMITS.maxImages)
    throw new Error('Too many image resources');
  if (tokenSets.length > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenSets)
    throw new Error('Too many Token Sets');
  if (themes.length > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemes)
    throw new Error('Too many Themes');
  if (themeGroups.length > NATIVE_SCENE_RESOURCE_LIMITS.maxTokenThemeGroups)
    throw new Error('Too many Theme Groups');
  if (activeThemes.length > NATIVE_SCENE_RESOURCE_LIMITS.maxActiveTokenThemes)
    throw new Error('Too many active Themes');
  if (programs.length > NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms)
    throw new Error('Too many program resources');

  let totalBytes = 0;
  fonts.forEach((candidate, index) => {
    const label = `resource bundle.fonts[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('font', candidate, label, true);
    totalBytes += (candidate.bytes as number[]).length;
    validateResourceEntryHash('font', candidate, label, true);
  });
  images.forEach((candidate, index) => {
    const label = `resource bundle.images[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('image', candidate, label, true);
    totalBytes += (candidate.bytes as number[]).length;
    validateResourceEntryHash('image', candidate, label, true);
  });
  assertNativeSceneLimit(
    totalBytes,
    NATIVE_SCENE_RESOURCE_LIMITS.maxBundleBytes,
    'Resource bundle total byte bound',
  );

  tokenSets.forEach((candidate, index) => {
    const label = `resource bundle.tokenSets[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('token-set', candidate, label, true);
    validateResourceEntryHash('token-set', candidate, label, true);
  });
  themes.forEach((candidate, index) => {
    const label = `resource bundle.themes[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('theme', candidate, label, true);
    validateResourceEntryHash('theme', candidate, label, true);
  });
  themeGroups.forEach((candidate, index) => {
    const label = `resource bundle.themeGroups[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('theme-group', candidate, label, true);
    validateResourceEntryHash('theme-group', candidate, label, true);
  });
  activeThemes.forEach((candidate, index) => {
    const label = `resource bundle.activeThemes[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('active-theme', candidate, label, true);
    validateResourceEntryHash('active-theme', candidate, label, true);
  });

  programs.forEach((candidate, index) => {
    const label = `resource bundle.programs[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('program', candidate, label, true);
    validateResourceEntryHash('program', candidate, label, true);
  });

  const value = input as unknown as NativeSceneResourceBundleV2;
  const fallbackFamilies = new Set(
    value.fonts
      .filter(({ isFallback }) => isFallback === true)
      .map(({ family }) => family),
  );
  if (fallbackFamilies.size > 1) {
    throw new Error(
      'resource bundle fallback fonts must belong to one logical family',
    );
  }
  assertSortedUnique(value.fonts, ({ id }) => id, 'font');
  assertSortedUnique(value.images, ({ id }) => id, 'image');
  assertSortedUnique(value.programs ?? [], ({ id }) => id, 'program');
  assertSortedUnique(value.tokenSets, ({ id }) => id, 'Token Set');
  assertSortedUnique(value.themes, ({ id }) => id, 'Theme');
  assertSortedUnique(value.themeGroups, ({ id }) => id, 'Theme Group');
  assertSortedUnique(
    value.activeThemes,
    ({ themeGroupId }) => themeGroupId,
    'active Theme',
  );

  const setIds = new Set(value.tokenSets.map(({ id }) => id));
  const themeIds = new Set(value.themes.map(({ id }) => id));
  const themeGroupIds = new Set(value.themeGroups.map(({ id }) => id));
  if (!Array.isArray(value.tokenSetOrder))
    throw new Error('resource bundle.tokenSetOrder must be an array');
  if (
    value.tokenSetOrder.length !== setIds.size ||
    new Set(value.tokenSetOrder).size !== value.tokenSetOrder.length ||
    value.tokenSetOrder.some(
      (setId) => typeof setId !== 'string' || !setIds.has(setId),
    )
  ) {
    throw new Error(
      'resource bundle.tokenSetOrder must be an exact Token Set permutation',
    );
  }
  object(value.tokenSetStatuses, 'resource bundle.tokenSetStatuses');
  if (
    Object.keys(value.tokenSetStatuses).length !== setIds.size ||
    [...setIds].some(
      (setId) =>
        !Object.hasOwn(value.tokenSetStatuses, setId) ||
        !['enabled', 'reference-only', 'disabled'].includes(
          value.tokenSetStatuses[setId] as string,
        ),
    ) ||
    Object.keys(value.tokenSetStatuses).some((setId) => !setIds.has(setId))
  ) {
    throw new Error(
      'resource bundle.tokenSetStatuses must exactly cover every Token Set',
    );
  }
  for (const mode of value.themes) {
    for (const selected of mode.tokenSetStatuses)
      if (!setIds.has(selected.tokenSetId))
        throw new Error(
          `Theme "${mode.id}" references missing Set "${selected.tokenSetId}"`,
        );
  }
  for (const collection of value.themeGroups) {
    for (const themeId of collection.themeIds)
      if (!themeIds.has(themeId))
        throw new Error(
          `Theme Group "${collection.id}" references missing Theme "${themeId}"`,
        );
  }
  const ownerByTokenThemeId = new Map<
    string,
    NativeSceneTokenThemeGroupResourceV2
  >();
  for (const group of value.themeGroups) {
    for (const themeId of group.themeIds) {
      const existingOwner = ownerByTokenThemeId.get(themeId);
      if (existingOwner)
        throw new Error(
          `Theme "${themeId}" has multiple Theme Group owners "${existingOwner.id}" and "${group.id}"`,
        );
      ownerByTokenThemeId.set(themeId, group);
    }
  }
  for (const tokenTheme of value.themes) {
    const owner = ownerByTokenThemeId.get(tokenTheme.id);
    if (!owner)
      throw new Error(
        `Theme "${tokenTheme.id}" is orphaned without a Theme Group owner`,
      );
    if (owner.id !== tokenTheme.themeGroupId)
      throw new Error(
        `Theme "${tokenTheme.id}" names Theme Group "${tokenTheme.themeGroupId}" but is owned by "${owner.id}"`,
      );
  }
  for (const active of value.activeThemes) {
    if (!themeGroupIds.has(active.themeGroupId))
      throw new Error(
        `Active Theme references missing Theme Group "${active.themeGroupId}"`,
      );
    if (!themeIds.has(active.themeId))
      throw new Error(
        `Active Theme references missing Theme "${active.themeId}"`,
      );
    const collection = value.themeGroups.find(
      ({ id }) => id === active.themeGroupId,
    )!;
    if (!collection.themeIds.includes(active.themeId))
      throw new Error(
        `Active Theme "${active.themeId}" is not in Theme Group "${active.themeGroupId}"`,
      );
  }

  const contextForStatuses = (
    statuses: ReadonlyMap<string, 'enabled' | 'reference-only' | 'disabled'>,
  ): Map<string, Token> => {
    const context = new Map<string, Token>();
    const tokenSetsById = new Map(
      value.tokenSets.map((set) => [set.id, set] as const),
    );
    for (const setId of value.tokenSetOrder) {
      const set = tokenSetsById.get(setId)!;
      if ((statuses.get(set.id) ?? 'disabled') === 'disabled') continue;
      for (const [path, token] of Object.entries(set.tokens))
        context.set(path, token as Token);
    }
    return context;
  };
  const validateContext = (
    context: ReadonlyMap<string, Token>,
    label: string,
  ): void => {
    const state = new Map<string, 0 | 1 | 2>();
    const order: string[] = [];
    for (const root of context.keys()) {
      if (state.get(root) === 2) continue;
      const stack = [
        {
          path: root,
          references: collectReferencedPaths(context.get(root)!.value),
          nextReference: 0,
        },
      ];
      state.set(root, 1);
      while (stack.length > 0) {
        const current = stack.at(-1)!;
        const reference = current.references[current.nextReference++];
        if (reference === undefined) {
          state.set(current.path, 2);
          order.push(current.path);
          stack.pop();
          continue;
        }
        if (!context.has(reference))
          throw new Error(
            `${label} token "${current.path}" references missing token "${reference}"`,
          );
        if (state.get(reference) === 1)
          throw new Error(`${label} token "${reference}" has a cycle`);
        if (state.get(reference) === 2) continue;
        state.set(reference, 1);
        stack.push({
          path: reference,
          references: collectReferencedPaths(context.get(reference)!.value),
          nextReference: 0,
        });
      }
    }

    const memo: TokenResolutionMemo = new Map();
    for (const path of order) {
      // One memo for the whole pass: `order` is topological, so each path finds
      // its predecessor cached and costs a single hop. `resolveFromContext`
      // returns a tagged ResolutionResult — anything other than `Resolved`
      // means the bundle is not closed.
      const result = resolveFromContext(path, context, undefined, memo);
      if (!isResolved(result))
        throw new Error(`${label} token "${path}" has an unresolvable source`);
    }
  };
  if (value.themes.length > 0) {
    for (const mode of value.themes) {
      validateContext(
        contextForStatuses(
          new Map(
            mode.tokenSetStatuses.map(({ tokenSetId, status }) => [
              tokenSetId,
              status,
            ]),
          ),
        ),
        `Theme "${mode.id}"`,
      );
    }
  }
  if (value.activeThemes.length > 0) {
    const statuses = new Map<
      string,
      'enabled' | 'reference-only' | 'disabled'
    >();
    const statusPriority = {
      disabled: 0,
      'reference-only': 1,
      enabled: 2,
    } as const;
    for (const active of value.activeThemes) {
      const mode = value.themes.find(({ id }) => id === active.themeId)!;
      for (const { tokenSetId, status } of mode.tokenSetStatuses) {
        const current = statuses.get(tokenSetId);
        if (
          current === undefined ||
          statusPriority[status] > statusPriority[current]
        ) {
          statuses.set(tokenSetId, status);
        }
      }
    }
    validateContext(contextForStatuses(statuses), 'Active Themes');
  } else {
    validateContext(
      contextForStatuses(new Map(Object.entries(value.tokenSetStatuses))),
      'Manual Token Set fallback',
    );
  }

  const bundle = deepFreeze(input as unknown as NativeSceneResourceBundleV2);
  verifiedResourceBundles.add(bundle);
  return bundle;
}

/** Validate the canonical logical-resource graph without manufacturing binary entries. */
export function decodeNativeSceneResourceMetadata(
  candidate: unknown,
): NativeSceneResourceMetadataV2 {
  const input = cloneCanonicalJson(candidate, {
    label: 'resource metadata',
    maxBytes: NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes,
  });
  object(input, 'resource metadata');
  exactKeys(input, RESOURCE_METADATA_KEYS, 'resource metadata');
  const bundle = decodeNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    ...input,
  });
  return deepFreeze({
    tokenSets: bundle.tokenSets,
    tokenSetOrder: bundle.tokenSetOrder,
    tokenSetStatuses: bundle.tokenSetStatuses,
    themes: bundle.themes,
    themeGroups: bundle.themeGroups,
    activeThemes: bundle.activeThemes,
  });
}

export function canonicalizeNativeSceneResourceBundle(input: unknown): string {
  return canonicalJsonStringify(decodeNativeSceneResourceBundle(input));
}

export function hashNativeSceneResourceBundle(input: unknown): string {
  const bundle = decodeNativeSceneResourceBundle(input);
  const retained = verifiedResourceHashes.get(bundle);
  if (retained !== undefined) return retained;
  const digest = hashCanonicalJsonValue(bundle);
  verifiedResourceHashes.set(bundle, digest);
  return digest;
}
