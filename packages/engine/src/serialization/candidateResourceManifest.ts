import {
  canonicalJsonStringify,
  cloneCanonicalJson,
  hashCanonicalJsonValue,
} from '@repo/shared';
import {
  decodeNativeSceneResourceMetadata,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneActiveTokenThemeResourceV2,
  type NativeSceneTokenSetResourceV2,
  type NativeSceneTokenThemeGroupResourceV2,
  type NativeSceneTokenThemeResourceV2,
} from './nativeSceneResources';

export const CANDIDATE_RESOURCE_MANIFEST_LIMITS = Object.freeze({
  maxBlobs: 512,
  maxLogicalResources: 512,
  maxLogicalMetadataBytes: 4 * 1024 * 1024,
  maxIndividualBodyBytes: NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
  maxTotalUniqueBodyBytes: 64 * 1024 * 1024,
  maxLogicalReferencesPerBody: NATIVE_SCENE_RESOURCE_LIMITS.maxFonts,
  maxArrayEntries: NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet,
  maxObjectKeys: NATIVE_SCENE_RESOURCE_LIMITS.maxTokensPerSet,
  maxIdLength: 256,
  maxMediaTypeLength: 128,
  maxAxisCount: 1,
});

export type CandidateResourceManifestErrorCode =
  | 'invalid-manifest'
  | 'manifest-size-limit'
  | 'resource-count-limit'
  | 'resource-size-limit'
  | 'resource-total-limit'
  | 'resource-reference-limit'
  | 'unsupported-media-type'
  | 'missing-binary'
  | 'resource-metadata-mismatch';

export class CandidateResourceManifestError extends Error {
  readonly code: CandidateResourceManifestErrorCode;

  constructor(code: CandidateResourceManifestErrorCode) {
    super(`Candidate resource manifest violates ${code}`);
    this.name = 'CandidateResourceManifestError';
    this.code = code;
  }
}

function manifestError(code: CandidateResourceManifestErrorCode): never {
  throw new CandidateResourceManifestError(code);
}

export type CandidateResourceDigestV1 = `sha256:${string}`;

export interface CandidateBinaryResourceDescriptorV1 {
  readonly digest: CandidateResourceDigestV1;
  readonly byteLength: number;
  readonly mediaType: string;
}

export interface CandidateFontResourceDescriptorV1 {
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
  readonly axes: Readonly<Record<string, number>>;
  readonly blobDigest: CandidateResourceDigestV1;
}

export interface CandidateImageResourceDescriptorV1 {
  readonly id: string;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly width: number;
  readonly height: number;
  readonly blobDigest: CandidateResourceDigestV1;
}

export interface CandidateResourceManifestV1 {
  readonly schemaVersion: 1;
  readonly blobs: readonly CandidateBinaryResourceDescriptorV1[];
  readonly fonts: readonly CandidateFontResourceDescriptorV1[];
  readonly images: readonly CandidateImageResourceDescriptorV1[];
  readonly tokenSets: readonly NativeSceneTokenSetResourceV2[];
  readonly tokenSetOrder: readonly string[];
  readonly tokenSetStatuses: Readonly<
    Record<string, 'enabled' | 'reference-only' | 'disabled'>
  >;
  readonly themes: readonly NativeSceneTokenThemeResourceV2[];
  readonly themeGroups: readonly NativeSceneTokenThemeGroupResourceV2[];
  readonly activeThemes: readonly NativeSceneActiveTokenThemeResourceV2[];
}

export type CandidateResourceManifestInputV1 = CandidateResourceManifestV1;

const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'blobs',
  'fonts',
  'images',
  'tokenSets',
  'tokenSetOrder',
  'tokenSetStatuses',
  'themes',
  'themeGroups',
  'activeThemes',
]);
const BLOB_KEYS = new Set(['digest', 'byteLength', 'mediaType']);
const FONT_KEYS = new Set([
  'id',
  'family',
  'weight',
  'style',
  'axes',
  'blobDigest',
]);
const IMAGE_KEYS = new Set(['id', 'mimeType', 'width', 'height', 'blobDigest']);

function record(
  value: unknown,
  label: string,
): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
}

function exactKeys(
  value: Record<string, unknown>,
  expected: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) {
      throw new Error(`${label} contains unknown field "${key}"`);
    }
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
  }
}

function boundedString(value: unknown, label: string, maximum: number): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximum
  ) {
    throw new Error(`${label} must be a bounded non-empty string`);
  }
  return value;
}

function integer(
  value: unknown,
  label: string,
  min: number,
  max: number,
): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  ) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`);
  }
  return value as number;
}

function digest(value: unknown, label: string): CandidateResourceDigestV1 {
  if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) {
    throw new Error(`${label} must be a raw SHA-256 digest`);
  }
  return value as CandidateResourceDigestV1;
}

function assertSortedUnique<T>(
  values: readonly T[],
  key: (value: T) => string,
  label: string,
): void {
  let previous: string | undefined;
  for (const value of values) {
    const current = key(value);
    if (current === previous)
      throw new Error(`Duplicate ${label} "${current}"`);
    if (previous !== undefined && previous > current) {
      throw new Error(`${label} entries are not canonically ordered`);
    }
    previous = current;
  }
}

function parseManifestUnchecked(value: unknown): CandidateResourceManifestV1 {
  let input: unknown;
  try {
    input = cloneCanonicalJson(value, {
      label: 'candidate resource manifest',
      maxBytes: CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalMetadataBytes,
      beforeArrayAllocation: ({ path, length }) => {
        const maximum =
          path === 'candidate resource manifest.blobs'
            ? CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxBlobs
            : path === 'candidate resource manifest.fonts'
              ? NATIVE_SCENE_RESOURCE_LIMITS.maxFonts
              : path === 'candidate resource manifest.images'
                ? NATIVE_SCENE_RESOURCE_LIMITS.maxImages
                : CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxArrayEntries;
        if (length > maximum) {
          manifestError('resource-count-limit');
        }
      },
      beforeObjectAllocation: ({ keyCount }) => {
        if (keyCount > CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxObjectKeys) {
          manifestError('resource-count-limit');
        }
      },
    });
  } catch (cause) {
    if (cause instanceof CandidateResourceManifestError) throw cause;
    if (
      cause instanceof Error &&
      cause.message.includes('canonical JSON byte bound exceeds limit')
    ) {
      manifestError('manifest-size-limit');
    }
    manifestError('invalid-manifest');
  }
  record(input, 'candidate resource manifest');
  exactKeys(input, TOP_LEVEL_KEYS, 'candidate resource manifest');
  if (input.schemaVersion !== 1) {
    throw new Error('Unsupported candidate resource manifest schemaVersion');
  }
  for (const key of [
    'blobs',
    'fonts',
    'images',
    'tokenSets',
    'tokenSetOrder',
    'themes',
    'themeGroups',
    'activeThemes',
  ] as const) {
    if (!Array.isArray(input[key])) {
      throw new Error(`candidate resource manifest.${key} must be an array`);
    }
  }
  record(
    input.tokenSetStatuses,
    'candidate resource manifest.tokenSetStatuses',
  );
  const rawBlobs = input.blobs as unknown[];
  const rawFonts = input.fonts as unknown[];
  const rawImages = input.images as unknown[];
  if (rawBlobs.length > CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxBlobs) {
    manifestError('resource-count-limit');
  }
  if (rawFonts.length > NATIVE_SCENE_RESOURCE_LIMITS.maxFonts) {
    manifestError('resource-count-limit');
  }
  if (rawImages.length > NATIVE_SCENE_RESOURCE_LIMITS.maxImages) {
    manifestError('resource-count-limit');
  }
  if (
    rawFonts.length + rawImages.length >
    CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalResources
  ) {
    manifestError('resource-count-limit');
  }

  const blobs: CandidateBinaryResourceDescriptorV1[] = rawBlobs.map(
    (raw, index) => {
      const label = `candidate resource manifest.blobs[${index}]`;
      record(raw, label);
      exactKeys(raw, BLOB_KEYS, label);
      const byteLength = integer(
        raw.byteLength,
        `${label}.byteLength`,
        1,
        Number.MAX_SAFE_INTEGER,
      );
      if (
        byteLength > CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxIndividualBodyBytes
      ) {
        manifestError('resource-size-limit');
      }
      const mediaType = boundedString(
        raw.mediaType,
        `${label}.mediaType`,
        CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxMediaTypeLength,
      );
      if (
        mediaType !== 'font/ttf' &&
        mediaType !== 'image/png' &&
        mediaType !== 'image/jpeg' &&
        mediaType !== 'image/webp'
      ) {
        manifestError('unsupported-media-type');
      }
      return Object.freeze({
        digest: digest(raw.digest, `${label}.digest`),
        byteLength,
        mediaType,
      });
    },
  );
  const descriptorMetadata = new Map<
    CandidateResourceDigestV1,
    Readonly<{ byteLength: number; mediaType: string }>
  >();
  for (const current of blobs) {
    const previous = descriptorMetadata.get(current.digest);
    if (previous === undefined) {
      descriptorMetadata.set(current.digest, current);
      continue;
    }
    if (
      previous.byteLength !== current.byteLength ||
      previous.mediaType !== current.mediaType
    ) {
      manifestError('resource-metadata-mismatch');
    }
    manifestError('invalid-manifest');
  }
  assertSortedUnique(blobs, (blob) => blob.digest, 'blob digest');
  const totalUniqueBodyBytes = blobs.reduce(
    (total, blob) => total + blob.byteLength,
    0,
  );
  if (
    totalUniqueBodyBytes >
    CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxTotalUniqueBodyBytes
  ) {
    manifestError('resource-total-limit');
  }
  const blobsByDigest = new Map(
    blobs.map((blob) => [blob.digest, blob] as const),
  );

  const fonts: CandidateFontResourceDescriptorV1[] = rawFonts.map(
    (raw, index) => {
      const label = `candidate resource manifest.fonts[${index}]`;
      record(raw, label);
      exactKeys(raw, FONT_KEYS, label);
      record(raw.axes, `${label}.axes`);
      const axisEntries = Object.entries(raw.axes);
      if (
        axisEntries.length > CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxAxisCount
      ) {
        manifestError('resource-metadata-mismatch');
      }
      const axes: Record<string, number> = {};
      for (const [tag, axisValue] of axisEntries.sort(([left], [right]) =>
        left.localeCompare(right),
      )) {
        boundedString(tag, `${label}.axes tag`, 16);
        if (typeof axisValue !== 'number' || !Number.isFinite(axisValue)) {
          manifestError('resource-metadata-mismatch');
        }
        if (tag !== 'wght') manifestError('resource-metadata-mismatch');
        axes[tag] = axisValue;
      }
      const blobDigest = digest(raw.blobDigest, `${label}.blobDigest`);
      const blob = blobsByDigest.get(blobDigest);
      if (blob === undefined) manifestError('missing-binary');
      if (blob.mediaType !== 'font/ttf')
        manifestError('resource-metadata-mismatch');
      if (raw.style !== 'normal' && raw.style !== 'italic') {
        manifestError('resource-metadata-mismatch');
      }
      if (
        !Number.isSafeInteger(raw.weight) ||
        (raw.weight as number) < 1 ||
        (raw.weight as number) > 1000
      )
        manifestError('resource-metadata-mismatch');
      const weight = raw.weight as number;
      if (axes.wght !== undefined && axes.wght !== weight) {
        manifestError('resource-metadata-mismatch');
      }
      return Object.freeze({
        id: boundedString(
          raw.id,
          `${label}.id`,
          CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxIdLength,
        ),
        family: boundedString(
          raw.family,
          `${label}.family`,
          CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxIdLength,
        ),
        weight,
        style: raw.style,
        axes: Object.freeze(axes),
        blobDigest,
      });
    },
  );
  assertSortedUnique(fonts, (font) => font.id, 'font id');
  const tupleDigests = new Map<string, CandidateResourceDigestV1>();
  for (const font of fonts) {
    const tuple = `${font.family}\u0000${font.weight}\u0000${font.style}`;
    const previous = tupleDigests.get(tuple);
    if (previous !== undefined && previous !== font.blobDigest) {
      manifestError('resource-metadata-mismatch');
    }
    tupleDigests.set(tuple, font.blobDigest);
  }

  const images: CandidateImageResourceDescriptorV1[] = rawImages.map(
    (raw, index) => {
      const label = `candidate resource manifest.images[${index}]`;
      record(raw, label);
      exactKeys(raw, IMAGE_KEYS, label);
      const blobDigest = digest(raw.blobDigest, `${label}.blobDigest`);
      const blob = blobsByDigest.get(blobDigest);
      if (blob === undefined) manifestError('missing-binary');
      if (
        raw.mimeType !== 'image/png' &&
        raw.mimeType !== 'image/jpeg' &&
        raw.mimeType !== 'image/webp'
      ) {
        manifestError('unsupported-media-type');
      }
      if (blob.mediaType !== raw.mimeType) {
        manifestError('resource-metadata-mismatch');
      }
      return Object.freeze({
        id: boundedString(
          raw.id,
          `${label}.id`,
          CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxIdLength,
        ),
        mimeType: raw.mimeType,
        width: integer(
          raw.width,
          `${label}.width`,
          1,
          NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
        ),
        height: integer(
          raw.height,
          `${label}.height`,
          1,
          NATIVE_SCENE_RESOURCE_LIMITS.maxImageDimension,
        ),
        blobDigest,
      });
    },
  );
  assertSortedUnique(images, (image) => image.id, 'image id');
  const logicalReferences = new Map<CandidateResourceDigestV1, number>();
  for (const blobDigest of [
    ...fonts.map((font) => font.blobDigest),
    ...images.map((image) => image.blobDigest),
  ]) {
    const next = (logicalReferences.get(blobDigest) ?? 0) + 1;
    if (next > CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalReferencesPerBody) {
      manifestError('resource-reference-limit');
    }
    logicalReferences.set(blobDigest, next);
  }
  const referencedBlobs = new Set([
    ...fonts.map((font) => font.blobDigest),
    ...images.map((image) => image.blobDigest),
  ]);
  const unreferenced = blobs.find((blob) => !referencedBlobs.has(blob.digest));
  if (unreferenced !== undefined) {
    throw new Error(
      `Blob "${unreferenced.digest}" is not referenced by logical metadata`,
    );
  }

  for (const image of images) {
    if (
      image.width * image.height >
      NATIVE_SCENE_RESOURCE_LIMITS.maxImagePixels
    ) {
      throw new Error(`Image "${image.id}" exceeds the pixel limit`);
    }
  }

  const nativeMetadata = decodeNativeSceneResourceMetadata({
    tokenSets: input.tokenSets as never,
    tokenSetOrder: input.tokenSetOrder as never,
    tokenSetStatuses: input.tokenSetStatuses as never,
    themes: input.themes as never,
    themeGroups: input.themeGroups as never,
    activeThemes: input.activeThemes as never,
  });

  return Object.freeze({
    schemaVersion: 1,
    blobs: Object.freeze(blobs),
    fonts: Object.freeze(fonts),
    images: Object.freeze(images),
    tokenSets: nativeMetadata.tokenSets,
    tokenSetOrder: nativeMetadata.tokenSetOrder,
    tokenSetStatuses: nativeMetadata.tokenSetStatuses,
    themes: nativeMetadata.themes,
    themeGroups: nativeMetadata.themeGroups,
    activeThemes: nativeMetadata.activeThemes,
  });
}

function parseManifest(value: unknown): CandidateResourceManifestV1 {
  try {
    return parseManifestUnchecked(value);
  } catch (cause) {
    if (cause instanceof CandidateResourceManifestError) throw cause;
    manifestError('invalid-manifest');
  }
}

export function decodeCandidateResourceManifest(
  value: unknown,
): CandidateResourceManifestV1 {
  return parseManifest(value);
}

export function createCandidateResourceManifest(
  input: CandidateResourceManifestInputV1,
): CandidateResourceManifestV1 {
  return parseManifest({
    ...input,
    blobs: [...input.blobs].sort((left, right) =>
      left.digest.localeCompare(right.digest),
    ),
    fonts: [...input.fonts].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
    images: [...input.images].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
  });
}

export function canonicalizeCandidateResourceManifest(value: unknown): string {
  return canonicalJsonStringify(decodeCandidateResourceManifest(value));
}

export function hashCandidateResourceManifest(value: unknown): string {
  return hashCanonicalJsonValue(decodeCandidateResourceManifest(value));
}
