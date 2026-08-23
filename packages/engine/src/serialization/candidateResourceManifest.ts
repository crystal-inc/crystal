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
  maxBlobs:
    NATIVE_SCENE_RESOURCE_LIMITS.maxFonts +
    NATIVE_SCENE_RESOURCE_LIMITS.maxImages,
  maxLogicalMetadataBytes: 4 * 1024 * 1024,
  maxIdLength: 256,
  maxMediaTypeLength: 128,
  maxAxisCount: 32,
});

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

function parseManifest(value: unknown): CandidateResourceManifestV1 {
  const input = cloneCanonicalJson(value, {
    label: 'candidate resource manifest',
    maxBytes: CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxLogicalMetadataBytes,
  });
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
    throw new Error('candidate resource manifest has too many blobs');
  }
  if (rawFonts.length > NATIVE_SCENE_RESOURCE_LIMITS.maxFonts) {
    throw new Error('candidate resource manifest has too many fonts');
  }
  if (rawImages.length > NATIVE_SCENE_RESOURCE_LIMITS.maxImages) {
    throw new Error('candidate resource manifest has too many images');
  }

  const blobs: CandidateBinaryResourceDescriptorV1[] = rawBlobs.map(
    (raw, index) => {
      const label = `candidate resource manifest.blobs[${index}]`;
      record(raw, label);
      exactKeys(raw, BLOB_KEYS, label);
      return Object.freeze({
        digest: digest(raw.digest, `${label}.digest`),
        byteLength: integer(
          raw.byteLength,
          `${label}.byteLength`,
          1,
          NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        ),
        mediaType: boundedString(
          raw.mediaType,
          `${label}.mediaType`,
          CANDIDATE_RESOURCE_MANIFEST_LIMITS.maxMediaTypeLength,
        ),
      });
    },
  );
  assertSortedUnique(blobs, (blob) => blob.digest, 'blob digest');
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
        throw new Error(`${label}.axes has too many entries`);
      }
      const axes: Record<string, number> = {};
      for (const [tag, axisValue] of axisEntries.sort(([left], [right]) =>
        left.localeCompare(right),
      )) {
        boundedString(tag, `${label}.axes tag`, 16);
        if (typeof axisValue !== 'number' || !Number.isFinite(axisValue)) {
          throw new Error(`${label}.axes.${tag} must be finite`);
        }
        axes[tag] = axisValue;
      }
      const blobDigest = digest(raw.blobDigest, `${label}.blobDigest`);
      const blob = blobsByDigest.get(blobDigest);
      if (blob === undefined)
        throw new Error(`${label} references a missing blob`);
      if (!blob.mediaType.startsWith('font/')) {
        throw new Error(`${label} references a non-font blob`);
      }
      if (raw.style !== 'normal' && raw.style !== 'italic') {
        throw new Error(`${label}.style is unsupported`);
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
        weight: integer(raw.weight, `${label}.weight`, 1, 1000),
        style: raw.style,
        axes: Object.freeze(axes),
        blobDigest,
      });
    },
  );
  assertSortedUnique(fonts, (font) => font.id, 'font id');

  const images: CandidateImageResourceDescriptorV1[] = rawImages.map(
    (raw, index) => {
      const label = `candidate resource manifest.images[${index}]`;
      record(raw, label);
      exactKeys(raw, IMAGE_KEYS, label);
      const blobDigest = digest(raw.blobDigest, `${label}.blobDigest`);
      const blob = blobsByDigest.get(blobDigest);
      if (blob === undefined)
        throw new Error(`${label} references a missing blob`);
      if (
        raw.mimeType !== 'image/png' &&
        raw.mimeType !== 'image/jpeg' &&
        raw.mimeType !== 'image/webp'
      ) {
        throw new Error(`${label}.mimeType is unsupported`);
      }
      if (blob.mediaType !== raw.mimeType) {
        throw new Error(`${label} media type does not match its blob`);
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
