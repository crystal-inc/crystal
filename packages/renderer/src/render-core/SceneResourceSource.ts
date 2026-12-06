import {
  decodeNativeSceneResourceBundle,
  describeNativeSceneBinaryBytes,
  NATIVE_SCENE_RESOURCE_LIMITS,
  type NativeSceneFontResourceV1,
  type NativeSceneImageResourceV1,
  type NativeSceneResourceBundleV2,
} from '@repo/engine/serialization';

import type { ProgramDefinition } from '@repo/paint';
import { canonicalJsonByteLength, copyBoundedBytes, copyCanonicalBytes } from '@repo/shared';
import { CANDIDATE_RENDER_LIMITS } from './candidateRenderLimits';
import type { CandidateRenderRequiredResourceV1 } from './candidateRenderContracts';

type CandidateRenderFontResourceV1 = Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'font' }
>;
type CandidateRenderImageResourceV1 = Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'image' }
>;

export interface SceneFontKeyV1 {
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
}

export interface FrozenSceneFontResourceV1
  extends SceneFontKeyV1, CandidateRenderFontResourceV1 {
  readonly bytes: Uint8Array;
}

export interface FrozenSceneImageResourceV1 extends CandidateRenderImageResourceV1 {
  readonly bytes: Uint8Array;
}

export interface FrozenSceneResourceSourceV1 {
  readonly kind: 'frozen';
  getFont(key: SceneFontKeyV1): FrozenSceneFontResourceV1 | undefined;
  getFontById(id: string): FrozenSceneFontResourceV1 | undefined;
  getImage(id: string): FrozenSceneImageResourceV1 | undefined;
  listFonts(): readonly FrozenSceneFontResourceV1[];
  listImages(): readonly FrozenSceneImageResourceV1[];
  /**
   * The program definitions the scene's program fills and effects name,
   * ordered by id. A renderer registers them before drawing the scene.
   */
  listPrograms(): readonly ProgramDefinition[];
}

const verifiedSources = new WeakSet<FrozenSceneResourceSourceV1>();

/** Factory provenance proves that every lookup copies already-validated, privately owned bytes. */
export function isVerifiedSceneResourceSource(
  source: FrozenSceneResourceSourceV1,
): boolean {
  return verifiedSources.has(source);
}

function cloneFont(font: FrozenSceneFontResourceV1): FrozenSceneFontResourceV1 {
  return Object.freeze({ ...font, bytes: new Uint8Array(font.bytes) });
}

function cloneImage(
  image: FrozenSceneImageResourceV1,
): FrozenSceneImageResourceV1 {
  return Object.freeze({ ...image, bytes: new Uint8Array(image.bytes) });
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareFonts(
  left: FrozenSceneFontResourceV1,
  right: FrozenSceneFontResourceV1,
): number {
  return (
    compareCodeUnits(left.family, right.family) ||
    left.weight - right.weight ||
    (left.style === right.style ? 0 : left.style === 'normal' ? -1 : 1) ||
    compareCodeUnits(left.id, right.id)
  );
}

export function createFrozenSceneResourceSource(
  input: NativeSceneResourceBundleV2,
): FrozenSceneResourceSourceV1 {
  // This source owns binary resources only; the collector separately resolves logical metadata.
  const bundle = decodeNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: input.fonts,
    images: input.images,
    ...(input.programs ? { programs: input.programs } : {}),
    tokenSets: [],
    tokenSetOrder: [],
    tokenSetStatuses: {},
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  const fonts = bundle.fonts
    .map(
      (font): FrozenSceneFontResourceV1 => ({
        kind: 'font',
        id: font.id,
        contentHash: font.contentHash,
        byteLength: font.bytes.length,
        family: font.family,
        weight: font.weight,
        style: font.style,
        ...(font.subsetTag === undefined ? {} : { subsetTag: font.subsetTag }),
        ...(font.isFallback ? { isFallback: true } : {}),
        bytes: copyCanonicalBytes(font.bytes),
      }),
    );
  const images = bundle.images.map(
    (image): FrozenSceneImageResourceV1 => ({
      kind: 'image',
      id: image.id,
      contentHash: image.contentHash,
      byteLength: image.bytes.length,
      mimeType: image.mimeType,
      declaredWidth: image.width,
      declaredHeight: image.height,
      bytes: copyCanonicalBytes(image.bytes),
    }),
  );

  // The bundle carries validated definitions; each read hands out a private copy.
  const programs: readonly ProgramDefinition[] = (bundle.programs ?? []).map(
    ({ contentHash: _contentHash, ...program }) =>
      structuredClone(program) as ProgramDefinition,
  );
  return frozenSource(fonts, images, programs);
}

function frozenSource(
  fonts: FrozenSceneFontResourceV1[],
  images: FrozenSceneImageResourceV1[],
  programs: readonly ProgramDefinition[],
): FrozenSceneResourceSourceV1 {
  // Every factory hands over its own arrays. All sessions observe the same
  // registration order, including a selection assembled in dependency order.
  fonts.sort(compareFonts);
  images.sort((a, b) => compareCodeUnits(a.id, b.id));
  const source: FrozenSceneResourceSourceV1 = {
    kind: 'frozen',
    getFont: (key) => {
      const font = fonts.find(
        (font) =>
          font.family === key.family &&
          font.weight === key.weight &&
          font.style === key.style,
      );
      return font ? cloneFont(font) : undefined;
    },
    getFontById: (id) => {
      const font = fonts.find((font) => font.id === id);
      return font ? cloneFont(font) : undefined;
    },
    getImage: (id) => {
      const image = images.find((image) => image.id === id);
      return image ? cloneImage(image) : undefined;
    },
    listFonts: () => Object.freeze(fonts.map(cloneFont)),
    listImages: () => Object.freeze(images.map(cloneImage)),
    listPrograms: () =>
      Object.freeze(
        programs.map(
          (program) => structuredClone(program) as ProgramDefinition,
        ),
      ),
  };
  Object.freeze(source);
  verifiedSources.add(source);
  return source;
}

type BinaryInput<T> = Omit<T, 'contentHash' | 'bytes'> & {
  readonly bytes: Uint8Array;
};
type RasterFontBytes = BinaryInput<NativeSceneFontResourceV1>;
type RasterImageBytes = BinaryInput<NativeSceneImageResourceV1>;

// The proof and exact wire contribution live only as long as this owned source.
const rasterSources = new WeakMap<FrozenSceneResourceSourceV1, number>();
export const isRasterByteSource = (source: FrozenSceneResourceSourceV1) =>
  rasterSources.has(source);

/** The wire bundle counted every input face and image before selection. */
export function assertRasterBundleBudget(
  source: FrozenSceneResourceSourceV1,
  logicalResources: NativeSceneResourceBundleV2,
): void {
  const binaryBytes = rasterSources.get(source);
  if (binaryBytes === undefined) throw new Error('unowned raster resource source');
  const maximum = NATIVE_SCENE_RESOURCE_LIMITS.maxCanonicalJsonBytes;
  if (binaryBytes + canonicalJsonByteLength(logicalResources, maximum, 'resource bundle') > maximum)
    throw new Error(`resource bundle canonical JSON byte bound exceeds limit ${maximum}`);
}

/** Take ownership of copies before the first await. External code may reuse or change its buffers. */
export async function createRasterByteSource(
  fonts: readonly RasterFontBytes[],
  images: readonly RasterImageBytes[],
  signal?: AbortSignal,
  logicalResources?: NativeSceneResourceBundleV2,
): Promise<FrozenSceneResourceSourceV1> {
  signal?.throwIfAborted();
  const limits = NATIVE_SCENE_RESOURCE_LIMITS;
  if (
    fonts.length > limits.maxFonts ||
    images.length > limits.maxImages ||
    fonts.length + images.length > CANDIDATE_RENDER_LIMITS.maxResources
  )
    throw new Error('resource count exceeds limit');
  let total = 0;
  const maxTotalBytes = Math.min(limits.maxBundleBytes, CANDIDATE_RENDER_LIMITS.maxInputResourceBytes);
  function own<T extends { bytes: Uint8Array }>(input: T) {
    const { bytes, ...metadata } = input;
    const owned = copyBoundedBytes(
      bytes,
      Math.min(limits.maxEntryBytes, maxTotalBytes - total),
    );
    if (!owned.byteLength) throw new Error('empty raster resource');
    total += owned.byteLength;
    return { metadata, bytes: owned };
  }
  const fontInputs = fonts.map(own);
  const imageInputs = images.map(own);
  const fallbackFamilies = new Set(
    fontInputs
      .filter(({ metadata }) => metadata.isFallback)
      .map(({ metadata }) => metadata.family),
  );
  if (fallbackFamilies.size > 1)
    throw new Error('fallback fonts must belong to one logical family');
  const tuples = new Set(
    fontInputs.map(({ metadata: face }) =>
      JSON.stringify([
        face.family,
        face.weight,
        face.style,
        face.subsetTag ?? null,
      ]),
    ),
  );
  if (
    tuples.size !== fonts.length ||
    new Set(fontInputs.map(({ metadata }) => metadata.id)).size !==
      fonts.length ||
    new Set(imageInputs.map(({ metadata }) => metadata.id)).size !==
      images.length
  )
    throw new Error('duplicate binary resource');
  const faces: FrozenSceneFontResourceV1[] = [];
  const pictures: FrozenSceneImageResourceV1[] = [];
  // Empty collection brackets belong to the logical bundle. Only separators
  // between entries in the same collection add bytes to that envelope.
  let binaryJsonBytes = Math.max(0, fonts.length - 1) + Math.max(0, images.length - 1);
  for (const { metadata, bytes } of fontInputs) {
    signal?.throwIfAborted();
    const { contentHash, canonicalEntryBytes } = await describeNativeSceneBinaryBytes(
      'font',
      metadata,
      bytes,
    );
    binaryJsonBytes += canonicalEntryBytes;
    const { isFallback, ...face } = metadata;
    faces.push({
      ...face,
      ...(isFallback ? { isFallback } : {}),
      kind: 'font',
      byteLength: bytes.byteLength,
      contentHash,
      bytes,
    });
  }
  for (const { metadata, bytes } of imageInputs) {
    signal?.throwIfAborted();
    const { contentHash, canonicalEntryBytes } = await describeNativeSceneBinaryBytes(
      'image',
      metadata,
      bytes,
    );
    binaryJsonBytes += canonicalEntryBytes;
    pictures.push({
      kind: 'image',
      id: metadata.id,
      mimeType: metadata.mimeType,
      declaredWidth: metadata.width,
      declaredHeight: metadata.height,
      byteLength: bytes.byteLength,
      contentHash,
      bytes,
    });
  }
  signal?.throwIfAborted();
  const source = frozenSource(faces, pictures, []);
  rasterSources.set(source, binaryJsonBytes);
  if (logicalResources) assertRasterBundleBudget(source, logicalResources);
  return source;
}

/** Give the session just the resources admitted for this selection. */
export function selectRasterByteSource(
  source: FrozenSceneResourceSourceV1,
  required: readonly CandidateRenderRequiredResourceV1[],
  logicalResources: NativeSceneResourceBundleV2,
): FrozenSceneResourceSourceV1 {
  if (!isRasterByteSource(source))
    throw new Error('unowned raster resource source');
  const fonts: FrozenSceneFontResourceV1[] = [];
  const images: FrozenSceneImageResourceV1[] = [];
  for (const resource of required) {
    if (resource.kind === 'font') {
      const font = source.getFontById(resource.id);
      if (!font) throw new Error('Missing selected font');
      fonts.push(font);
    } else {
      const image = source.getImage(resource.id);
      if (!image) throw new Error('Missing selected image');
      images.push(image);
    }
  }
  const programs = logicalResources.programs?.length
    ? createFrozenSceneResourceSource(logicalResources).listPrograms()
    : [];
  return frozenSource(fonts, images, programs);
}
