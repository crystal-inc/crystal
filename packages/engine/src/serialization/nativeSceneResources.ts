import type { Variable } from '../variables/types';
import { collectReferencedPaths } from '../variables/usage';
import {
  isResolved,
  resolveFromContext,
  type VariableResolutionMemo,
} from '../variables/resolution';
import {
  assertCanonicalJsonValue,
  canonicalJsonStringify,
  cloneCanonicalJson,
  hashCanonicalJsonValue,
} from '@repo/shared';
import type { NativeSceneReadonly } from './nativeSceneSnapshotTypes';
import { validateVariable } from './nativeSceneVariableValidation';
import { assertNativeSceneLimit } from './nativeSceneLimitValidation';

export const NATIVE_SCENE_RESOURCE_LIMITS = Object.freeze({
  maxFonts: 128,
  maxImages: 512,
  maxVariableSets: 256,
  maxVariableModes: 256,
  maxVariableCollections: 128,
  maxActiveVariableModes: 128,
  maxVariablesPerSet: 10_000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxBundleBytes: 128 * 1024 * 1024,
  maxImageDimension: 32_768,
  maxImagePixels: 100_000_000,
  maxCanonicalJsonBytes: 256 * 1024 * 1024,
});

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

export interface NativeSceneVariableSetResourceV1 {
  readonly id: string;
  readonly name: string;
  readonly variables: Readonly<Record<string, NativeSceneReadonly<Variable>>>;
  readonly contentHash: string;
}

export interface NativeSceneVariableModeResourceV1 {
  readonly id: string;
  readonly name: string;
  readonly group: string;
  readonly selectedSets: readonly {
    readonly setId: string;
    readonly status: 'enabled' | 'source' | 'disabled';
  }[];
  readonly contentHash: string;
}

export interface NativeSceneVariableCollectionResourceV1 {
  readonly id: string;
  readonly name: string;
  readonly modeIds: readonly string[];
  readonly contentHash: string;
}

export interface NativeSceneActiveVariableModeResourceV1 {
  readonly collectionId: string;
  readonly modeId: string;
  readonly contentHash: string;
}

export interface NativeSceneResourceBundleV1 {
  readonly schemaVersion: 1;
  readonly fonts: readonly NativeSceneFontResourceV1[];
  readonly images: readonly NativeSceneImageResourceV1[];
  readonly variableSets: readonly NativeSceneVariableSetResourceV1[];
  readonly variableModes: readonly NativeSceneVariableModeResourceV1[];
  readonly variableCollections: readonly NativeSceneVariableCollectionResourceV1[];
  readonly activeVariableModes: readonly NativeSceneActiveVariableModeResourceV1[];
}

type WithoutHash<T> = Omit<T, 'contentHash'> & {
  readonly contentHash?: string;
};
export interface NativeSceneResourceBundleInputV1 {
  readonly schemaVersion: 1;
  readonly fonts: readonly WithoutHash<NativeSceneFontResourceV1>[];
  readonly images: readonly WithoutHash<NativeSceneImageResourceV1>[];
  readonly variableSets: readonly WithoutHash<NativeSceneVariableSetResourceV1>[];
  readonly variableModes: readonly WithoutHash<NativeSceneVariableModeResourceV1>[];
  readonly variableCollections: readonly WithoutHash<NativeSceneVariableCollectionResourceV1>[];
  readonly activeVariableModes: readonly WithoutHash<NativeSceneActiveVariableModeResourceV1>[];
}

const HASH_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BUNDLE_KEYS = new Set([
  'schemaVersion',
  'fonts',
  'images',
  'variableSets',
  'variableModes',
  'variableCollections',
  'activeVariableModes',
]);
const FONT_PAYLOAD_KEYS = new Set(['id', 'family', 'weight', 'style', 'bytes']);
const IMAGE_PAYLOAD_KEYS = new Set([
  'id',
  'mimeType',
  'width',
  'height',
  'bytes',
]);
const SET_PAYLOAD_KEYS = new Set(['id', 'name', 'variables']);
const MODE_PAYLOAD_KEYS = new Set(['id', 'name', 'group', 'selectedSets']);
const COLLECTION_PAYLOAD_KEYS = new Set(['id', 'name', 'modeIds']);
const ACTIVE_PAYLOAD_KEYS = new Set(['collectionId', 'modeId']);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>))
      deepFreeze(child);
  }
  return value;
}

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

export type NativeSceneResourceEntryKind =
  | 'font'
  | 'image'
  | 'variable-set'
  | 'variable-mode'
  | 'variable-collection'
  | 'active-variable-mode';

function resourceEntryPayloadKeys(
  kind: NativeSceneResourceEntryKind,
): ReadonlySet<string> {
  switch (kind) {
    case 'font':
      return FONT_PAYLOAD_KEYS;
    case 'image':
      return IMAGE_PAYLOAD_KEYS;
    case 'variable-set':
      return SET_PAYLOAD_KEYS;
    case 'variable-mode':
      return MODE_PAYLOAD_KEYS;
    case 'variable-collection':
      return COLLECTION_PAYLOAD_KEYS;
    case 'active-variable-mode':
      return ACTIVE_PAYLOAD_KEYS;
    default:
      throw new Error(`Unknown native scene resource entry kind "${kind}"`);
  }
}

function validateResourceEntryShape(
  kind: NativeSceneResourceEntryKind,
  entry: Record<string, unknown>,
  label: string,
  requireHash: boolean,
): void {
  const payloadKeys = resourceEntryPayloadKeys(kind);
  const allowed = new Set([...payloadKeys, 'contentHash']);
  if (requireHash) exactKeys(entry, allowed, label);
  else {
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
      bytes(entry.bytes, `${label}.bytes`);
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
      bytes(entry.bytes, `${label}.bytes`);
      break;
    case 'variable-set':
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      object(entry.variables, `${label}.variables`);
      if (
        Object.keys(entry.variables).length >
        NATIVE_SCENE_RESOURCE_LIMITS.maxVariablesPerSet
      )
        throw new Error(`${label} has too many variables`);
      for (const [path, variable] of Object.entries(entry.variables)) {
        string(path, `${label}.variables path`);
        validateVariable(variable, `${label}.variables.${path}`);
      }
      break;
    case 'variable-mode': {
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      string(entry.group, `${label}.group`);
      if (!Array.isArray(entry.selectedSets))
        throw new Error(`${label}.selectedSets must be an array`);
      if (
        entry.selectedSets.length > NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets
      )
        throw new Error(`${label}.selectedSets has too many entries`);
      const selectedSetIds = new Set<string>();
      entry.selectedSets.forEach((selected, selectedIndex) => {
        const selectedLabel = `${label}.selectedSets[${selectedIndex}]`;
        object(selected, selectedLabel);
        exactKeys(selected, new Set(['setId', 'status']), selectedLabel);
        string(selected.setId, `${selectedLabel}.setId`);
        if (selectedSetIds.has(selected.setId))
          throw new Error(
            `${label}.selectedSets has duplicate set "${selected.setId}"`,
          );
        selectedSetIds.add(selected.setId);
        if (
          !['enabled', 'source', 'disabled'].includes(selected.status as string)
        )
          throw new Error(`${selectedLabel}.status is invalid`);
      });
      break;
    }
    case 'variable-collection': {
      string(entry.id, `${label}.id`);
      string(entry.name, `${label}.name`);
      if (!Array.isArray(entry.modeIds))
        throw new Error(`${label}.modeIds must be an array`);
      if (entry.modeIds.length > NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes)
        throw new Error(`${label}.modeIds has too many entries`);
      const modeIds = new Set<string>();
      entry.modeIds.forEach((modeId, modeIndex) => {
        string(modeId, `${label}.modeIds[${modeIndex}]`);
        if (modeIds.has(modeId))
          throw new Error(`${label}.modeIds has duplicate mode "${modeId}"`);
        modeIds.add(modeId);
      });
      break;
    }
    case 'active-variable-mode':
      string(entry.collectionId, `${label}.collectionId`);
      string(entry.modeId, `${label}.modeId`);
      break;
  }
}

function computeNativeSceneResourceEntryHash(
  kind: NativeSceneResourceEntryKind,
  entry: Record<string, unknown>,
): string {
  const payload = payloadWithoutHash(entry);
  return hashCanonicalJsonValue({ kind, payload });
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
    payloadWithoutHash(value as Record<string, unknown>),
  ) as T;
  return {
    ...payload,
    contentHash: hashNativeSceneResourceEntry(kind, payload),
  };
}

export function createNativeSceneResourceBundle(
  input: NativeSceneResourceBundleInputV1,
): NativeSceneResourceBundleV1 {
  assertCanonicalJsonValue(input, 'resource bundle input');
  object(input, 'resource bundle input');
  exactKeys(input, BUNDLE_KEYS, 'resource bundle input');
  if (input.schemaVersion !== 1) {
    throw new Error('Unsupported native scene resource bundle schemaVersion');
  }
  for (const key of [
    'fonts',
    'images',
    'variableSets',
    'variableModes',
    'variableCollections',
    'activeVariableModes',
  ] as const) {
    if (!Array.isArray(input[key]))
      throw new Error(`resource bundle input.${key} must be an array`);
  }
  const created = {
    schemaVersion: 1 as const,
    fonts: input.fonts.map((entry) => withHash('font', entry)).sort(byId),
    images: input.images.map((entry) => withHash('image', entry)).sort(byId),
    variableSets: input.variableSets
      .map((entry) => withHash('variable-set', entry))
      .sort(byId),
    variableModes: input.variableModes
      .map((entry) => withHash('variable-mode', entry))
      .sort(byId),
    variableCollections: input.variableCollections
      .map((entry) => withHash('variable-collection', entry))
      .sort(byId),
    activeVariableModes: input.activeVariableModes
      .map((entry) => withHash('active-variable-mode', entry))
      .sort((a, b) => compareCanonicalStrings(a.collectionId, b.collectionId)),
  };
  return decodeNativeSceneResourceBundle(created);
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return compareCanonicalStrings(a.id, b.id);
}

function compareCanonicalStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function decodeNativeSceneResourceBundle(
  candidate: unknown,
  options: NativeSceneResourceDecodeOptions = {},
): NativeSceneResourceBundleV1 {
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
  let observedBinaryResourceCount = 0;
  let observedBinaryResourceBytes = 0;
  const topLevelArrayLimits = new Map<string, number>([
    ['resource bundle.fonts', NATIVE_SCENE_RESOURCE_LIMITS.maxFonts],
    ['resource bundle.images', NATIVE_SCENE_RESOURCE_LIMITS.maxImages],
    [
      'resource bundle.variableSets',
      NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets,
    ],
    [
      'resource bundle.variableModes',
      NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes,
    ],
    [
      'resource bundle.variableCollections',
      NATIVE_SCENE_RESOURCE_LIMITS.maxVariableCollections,
    ],
    [
      'resource bundle.activeVariableModes',
      NATIVE_SCENE_RESOURCE_LIMITS.maxActiveVariableModes,
    ],
  ]);
  const input = cloneCanonicalJson(candidate, {
    label: 'resource bundle',
    maxBytes: NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes,
    beforeArrayAllocation: ({ path, length }) => {
      const topLevelMaximum = topLevelArrayLimits.get(path);
      if (topLevelMaximum !== undefined) {
        assertNativeSceneLimit(length, topLevelMaximum, `${path} count`);
      }
      if (path === 'resource bundle.fonts' || path === 'resource bundle.images') {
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
      if (/^resource bundle\.(?:fonts|images)\[(?:0|[1-9]\d*)\]\.bytes$/.test(path)) {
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
      if (/^resource bundle\.variableModes\[(?:0|[1-9]\d*)\]\.selectedSets$/.test(path)) {
        assertNativeSceneLimit(
          length,
          NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets,
          `${path} count`,
        );
      }
      if (/^resource bundle\.variableCollections\[(?:0|[1-9]\d*)\]\.modeIds$/.test(path)) {
        assertNativeSceneLimit(
          length,
          NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes,
          `${path} count`,
        );
      }
    },
    beforeObjectAllocation: ({ path, keyCount }) => {
      if (
        /^resource bundle\.variableSets\[(?:0|[1-9]\d*)\]\.variables$/.test(
          path,
        )
      ) {
        assertNativeSceneLimit(
          keyCount,
          NATIVE_SCENE_RESOURCE_LIMITS.maxVariablesPerSet,
          `${path} count`,
        );
      }
    },
  });
  object(input, 'resource bundle');
  exactKeys(input, BUNDLE_KEYS, 'resource bundle');
  if (input.schemaVersion !== 1)
    throw new Error('Unsupported native scene resource bundle schemaVersion');
  const arrays = [
    'fonts',
    'images',
    'variableSets',
    'variableModes',
    'variableCollections',
    'activeVariableModes',
  ] as const;
  for (const key of arrays)
    if (!Array.isArray(input[key]))
      throw new Error(`resource bundle.${key} must be an array`);

  const fonts = input.fonts as unknown[];
  const images = input.images as unknown[];
  const variableSets = input.variableSets as unknown[];
  const variableModes = input.variableModes as unknown[];
  const variableCollections = input.variableCollections as unknown[];
  const activeVariableModes = input.activeVariableModes as unknown[];

  if (fonts.length > NATIVE_SCENE_RESOURCE_LIMITS.maxFonts)
    throw new Error('Too many font resources');
  if (images.length > NATIVE_SCENE_RESOURCE_LIMITS.maxImages)
    throw new Error('Too many image resources');
  if (variableSets.length > NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets)
    throw new Error('Too many variable sets');
  if (variableModes.length > NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes)
    throw new Error('Too many variable modes');
  if (
    variableCollections.length >
    NATIVE_SCENE_RESOURCE_LIMITS.maxVariableCollections
  )
    throw new Error('Too many variable collections');
  if (
    activeVariableModes.length >
    NATIVE_SCENE_RESOURCE_LIMITS.maxActiveVariableModes
  )
    throw new Error('Too many active variable modes');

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

  variableSets.forEach((candidate, index) => {
    const label = `resource bundle.variableSets[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('variable-set', candidate, label, true);
    validateResourceEntryHash('variable-set', candidate, label, true);
  });
  variableModes.forEach((candidate, index) => {
    const label = `resource bundle.variableModes[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('variable-mode', candidate, label, true);
    validateResourceEntryHash('variable-mode', candidate, label, true);
  });
  variableCollections.forEach((candidate, index) => {
    const label = `resource bundle.variableCollections[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('variable-collection', candidate, label, true);
    validateResourceEntryHash('variable-collection', candidate, label, true);
  });
  activeVariableModes.forEach((candidate, index) => {
    const label = `resource bundle.activeVariableModes[${index}]`;
    object(candidate, label);
    validateResourceEntryShape('active-variable-mode', candidate, label, true);
    validateResourceEntryHash('active-variable-mode', candidate, label, true);
  });

  const value = input as unknown as NativeSceneResourceBundleV1;
  assertSortedUnique(value.fonts, ({ id }) => id, 'font');
  assertSortedUnique(value.images, ({ id }) => id, 'image');
  assertSortedUnique(value.variableSets, ({ id }) => id, 'variable set');
  assertSortedUnique(value.variableModes, ({ id }) => id, 'variable mode');
  assertSortedUnique(
    value.variableCollections,
    ({ id }) => id,
    'variable collection',
  );
  assertSortedUnique(
    value.activeVariableModes,
    ({ collectionId }) => collectionId,
    'active variable mode',
  );

  const setIds = new Set(value.variableSets.map(({ id }) => id));
  const modeIds = new Set(value.variableModes.map(({ id }) => id));
  const collectionIds = new Set(value.variableCollections.map(({ id }) => id));
  for (const mode of value.variableModes) {
    for (const selected of mode.selectedSets)
      if (!setIds.has(selected.setId))
        throw new Error(
          `Variable mode "${mode.id}" references missing set "${selected.setId}"`,
        );
  }
  for (const collection of value.variableCollections) {
    for (const modeId of collection.modeIds)
      if (!modeIds.has(modeId))
        throw new Error(
          `Variable collection "${collection.id}" references missing mode "${modeId}"`,
        );
  }
  for (const active of value.activeVariableModes) {
    if (!collectionIds.has(active.collectionId))
      throw new Error(
        `Active mode references missing collection "${active.collectionId}"`,
      );
    if (!modeIds.has(active.modeId))
      throw new Error(`Active mode references missing mode "${active.modeId}"`);
    const collection = value.variableCollections.find(
      ({ id }) => id === active.collectionId,
    )!;
    if (!collection.modeIds.includes(active.modeId))
      throw new Error(
        `Active mode "${active.modeId}" is not in collection "${active.collectionId}"`,
      );
  }

  const contextForStatuses = (
    statuses: ReadonlyMap<string, 'enabled' | 'source' | 'disabled'>,
  ): Map<string, Variable> => {
    const context = new Map<string, Variable>();
    for (const set of value.variableSets) {
      if ((statuses.get(set.id) ?? 'disabled') === 'disabled') continue;
      for (const [path, variable] of Object.entries(set.variables))
        context.set(path, variable as Variable);
    }
    return context;
  };
  const validateContext = (
    context: ReadonlyMap<string, Variable>,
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
            `${label} variable "${current.path}" references missing variable "${reference}"`,
          );
        if (state.get(reference) === 1)
          throw new Error(`${label} variable "${reference}" has a cycle`);
        if (state.get(reference) === 2) continue;
        state.set(reference, 1);
        stack.push({
          path: reference,
          references: collectReferencedPaths(context.get(reference)!.value),
          nextReference: 0,
        });
      }
    }

    const memo: VariableResolutionMemo = new Map();
    for (const path of order) {
      // One memo for the whole pass: `order` is topological, so each path finds
      // its predecessor cached and costs a single hop. `resolveFromContext`
      // returns a tagged ResolutionResult — anything other than `Resolved`
      // means the bundle is not closed.
      const result = resolveFromContext(path, context, undefined, memo);
      if (!isResolved(result))
        throw new Error(
          `${label} variable "${path}" has an unresolvable source`,
        );
    }
  };
  if (value.variableModes.length === 0) {
    validateContext(
      contextForStatuses(
        new Map(value.variableSets.map(({ id }) => [id, 'enabled'] as const)),
      ),
      'Resource bundle',
    );
  } else {
    for (const mode of value.variableModes) {
      validateContext(
        contextForStatuses(
          new Map(
            mode.selectedSets.map(({ setId, status }) => [setId, status]),
          ),
        ),
        `Variable mode "${mode.id}"`,
      );
    }
    if (value.activeVariableModes.length > 0) {
      const statuses = new Map<string, 'enabled' | 'source' | 'disabled'>();
      for (const active of value.activeVariableModes) {
        const mode = value.variableModes.find(
          ({ id }) => id === active.modeId,
        )!;
        for (const { setId, status } of mode.selectedSets)
          statuses.set(setId, status);
      }
      validateContext(contextForStatuses(statuses), 'Active variable modes');
    }
  }

  return deepFreeze(input as unknown as NativeSceneResourceBundleV1);
}

export function canonicalizeNativeSceneResourceBundle(input: unknown): string {
  return canonicalJsonStringify(decodeNativeSceneResourceBundle(input));
}

export function hashNativeSceneResourceBundle(input: unknown): string {
  return hashCanonicalJsonValue(decodeNativeSceneResourceBundle(input));
}
