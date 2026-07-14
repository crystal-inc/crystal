import type { ResolvedValue, Variable } from '../variables/types';
import { collectReferencedPaths } from '../variables/usage';
import { resolveFromContext } from '../variables/resolution/references';
import {
  assertCanonicalJsonValue,
  canonicalJsonByteLength,
  canonicalJsonStringify,
  cloneCanonicalJson,
  hashCanonicalJsonValue,
} from './canonicalJson';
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
const FONT_KEYS = new Set([
  'id',
  'family',
  'weight',
  'style',
  'bytes',
  'contentHash',
]);
const IMAGE_KEYS = new Set([
  'id',
  'mimeType',
  'width',
  'height',
  'bytes',
  'contentHash',
]);
const SET_KEYS = new Set(['id', 'name', 'variables', 'contentHash']);
const MODE_KEYS = new Set([
  'id',
  'name',
  'group',
  'selectedSets',
  'contentHash',
]);
const COLLECTION_KEYS = new Set(['id', 'name', 'modeIds', 'contentHash']);
const ACTIVE_KEYS = new Set(['collectionId', 'modeId', 'contentHash']);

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

export function hashNativeSceneResourceEntry(
  kind: NativeSceneResourceEntryKind,
  entry: object,
): string {
  const payload = payloadWithoutHash(entry as Record<string, unknown>);
  return hashCanonicalJsonValue({ kind, payload });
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
  input: unknown,
): NativeSceneResourceBundleV1 {
  assertCanonicalJsonValue(input, 'resource bundle');
  assertNativeSceneLimit(
    canonicalJsonByteLength(input),
    NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes,
    'Resource bundle canonical JSON byte bound',
  );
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
  const validateHash = (
    kind: NativeSceneResourceEntryKind,
    entry: Record<string, unknown>,
    label: string,
  ): void => {
    if (
      typeof entry.contentHash !== 'string' ||
      !HASH_PATTERN.test(entry.contentHash)
    )
      throw new Error(`${label} has an invalid content hash`);
    const expected = hashNativeSceneResourceEntry(kind, entry);
    if (entry.contentHash !== expected)
      throw new Error(`${label} content hash mismatch`);
  };

  fonts.forEach((candidate, index) => {
    const label = `resource bundle.fonts[${index}]`;
    object(candidate, label);
    exactKeys(candidate, FONT_KEYS, label);
    string(candidate.id, `${label}.id`);
    string(candidate.family, `${label}.family`);
    integer(candidate.weight, `${label}.weight`, 1, 1000);
    if (candidate.style !== 'normal' && candidate.style !== 'italic')
      throw new Error(`${label}.style is unsupported`);
    bytes(candidate.bytes, `${label}.bytes`);
    totalBytes += candidate.bytes.length;
    validateHash('font', candidate, label);
  });
  images.forEach((candidate, index) => {
    const label = `resource bundle.images[${index}]`;
    object(candidate, label);
    exactKeys(candidate, IMAGE_KEYS, label);
    string(candidate.id, `${label}.id`);
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(
        candidate.mimeType as string,
      )
    )
      throw new Error(`${label}.mimeType is unsupported`);
    integer(
      candidate.width,
      `${label}.width`,
      1,
      NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
    );
    integer(
      candidate.height,
      `${label}.height`,
      1,
      NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
    );
    if (
      (candidate.width as number) * (candidate.height as number) >
      NATIVE_SCENE_RESOURCE_LIMITS.maxImagePixels
    ) {
      throw new Error(`${label} exceeds the image pixel bound`);
    }
    bytes(candidate.bytes, `${label}.bytes`);
    totalBytes += candidate.bytes.length;
    validateHash('image', candidate, label);
  });
  assertNativeSceneLimit(
    totalBytes,
    NATIVE_SCENE_RESOURCE_LIMITS.maxBundleBytes,
    'Resource bundle total byte bound',
  );

  variableSets.forEach((candidate, index) => {
    const label = `resource bundle.variableSets[${index}]`;
    object(candidate, label);
    exactKeys(candidate, SET_KEYS, label);
    string(candidate.id, `${label}.id`);
    string(candidate.name, `${label}.name`);
    object(candidate.variables, `${label}.variables`);
    if (
      Object.keys(candidate.variables).length >
      NATIVE_SCENE_RESOURCE_LIMITS.maxVariablesPerSet
    )
      throw new Error(`${label} has too many variables`);
    for (const [path, variable] of Object.entries(candidate.variables)) {
      string(path, `${label}.variables path`);
      validateVariable(variable, `${label}.variables.${path}`);
    }
    validateHash('variable-set', candidate, label);
  });
  variableModes.forEach((candidate, index) => {
    const label = `resource bundle.variableModes[${index}]`;
    object(candidate, label);
    exactKeys(candidate, MODE_KEYS, label);
    string(candidate.id, `${label}.id`);
    string(candidate.name, `${label}.name`);
    string(candidate.group, `${label}.group`);
    if (!Array.isArray(candidate.selectedSets))
      throw new Error(`${label}.selectedSets must be an array`);
    if (
      candidate.selectedSets.length >
      NATIVE_SCENE_RESOURCE_LIMITS.maxVariableSets
    )
      throw new Error(`${label}.selectedSets has too many entries`);
    const selectedSetIds = new Set<string>();
    candidate.selectedSets.forEach((selected, selectedIndex) => {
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
    validateHash('variable-mode', candidate, label);
  });
  variableCollections.forEach((candidate, index) => {
    const label = `resource bundle.variableCollections[${index}]`;
    object(candidate, label);
    exactKeys(candidate, COLLECTION_KEYS, label);
    string(candidate.id, `${label}.id`);
    string(candidate.name, `${label}.name`);
    if (!Array.isArray(candidate.modeIds))
      throw new Error(`${label}.modeIds must be an array`);
    if (
      candidate.modeIds.length > NATIVE_SCENE_RESOURCE_LIMITS.maxVariableModes
    )
      throw new Error(`${label}.modeIds has too many entries`);
    const collectionModeIds = new Set<string>();
    candidate.modeIds.forEach((modeId, modeIndex) => {
      string(modeId, `${label}.modeIds[${modeIndex}]`);
      if (collectionModeIds.has(modeId))
        throw new Error(`${label}.modeIds has duplicate mode "${modeId}"`);
      collectionModeIds.add(modeId);
    });
    validateHash('variable-collection', candidate, label);
  });
  activeVariableModes.forEach((candidate, index) => {
    const label = `resource bundle.activeVariableModes[${index}]`;
    object(candidate, label);
    exactKeys(candidate, ACTIVE_KEYS, label);
    string(candidate.collectionId, `${label}.collectionId`);
    string(candidate.modeId, `${label}.modeId`);
    validateHash('active-variable-mode', candidate, label);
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
    const visit = (path: string): void => {
      if (state.get(path) === 1)
        throw new Error(`${label} variable "${path}" has a cycle`);
      if (state.get(path) === 2) return;
      const variable = context.get(path)!;
      state.set(path, 1);
      for (const reference of collectReferencedPaths(variable.value)) {
        if (!context.has(reference))
          throw new Error(
            `${label} variable "${path}" references missing variable "${reference}"`,
          );
        visit(reference);
      }
      state.set(path, 2);
    };
    for (const path of context.keys()) visit(path);

    const memo = new Map<string, ResolvedValue>();
    for (const path of context.keys()) {
      if (resolveFromContext(path, context, undefined, memo) === undefined)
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

  return deepFreeze(
    cloneCanonicalJson(input) as unknown as NativeSceneResourceBundleV1,
  );
}

export function canonicalizeNativeSceneResourceBundle(input: unknown): string {
  return canonicalJsonStringify(decodeNativeSceneResourceBundle(input));
}

export function hashNativeSceneResourceBundle(input: unknown): string {
  return hashCanonicalJsonValue(decodeNativeSceneResourceBundle(input));
}
