import {
  createNativeSceneResourceBundle,
  NATIVE_SCENE_RESOURCE_LIMITS,
  prepareNativeSceneBinaryResourceHash,
  type NativeSceneImageResourceV1,
} from '@repo/engine/serialization';
import { buildCanonicalByteArray, measureDevWork } from '@repo/shared';
import { runStepsInSlices } from '@repo/workspace/operations';
import {
  abortableWriteSlices,
  MAIN_THREAD_WRITE_SLICES,
} from '@/shared/mainThreadWriteSlices';
import type { LookPrograms } from './collectLookPrograms';
import type { LocalEditorFontFace } from './sceneFonts';

export type LookImageSource = Omit<NativeSceneImageResourceV1, 'bytes' | 'contentHash'> & {
  readonly bytes: Uint8Array;
};

export function lookResourceBundle(
  fonts: readonly Awaited<ReturnType<typeof fontResource>>[],
  images: readonly Omit<NativeSceneImageResourceV1, 'contentHash'>[],
  programs: LookPrograms['programs'],
) {
  return createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts,
    images,
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
    programs,
  });
}

type DriveBinary = (
  steps: Generator<void, readonly number[], void>,
) => Promise<readonly number[]>;

export async function prepareLookResourceBundle(
  fonts: readonly LocalEditorFontFace[],
  images: readonly LookImageSource[],
  programs: LookPrograms['programs'],
  signal: AbortSignal | undefined,
) {
  const slices = signal ? abortableWriteSlices(signal) : MAIN_THREAD_WRITE_SLICES;
  const drive: DriveBinary = (steps) => runStepsInSlices(steps, slices);
  const preparedFonts: Awaited<ReturnType<typeof fontResource>>[] = [];
  const preparedImages: Omit<NativeSceneImageResourceV1, 'contentHash'>[] = [];
  for (const face of fonts) {
    signal?.throwIfAborted();
    const font = await fontResource(face, drive);
    await prepareNativeSceneBinaryResourceHash('font', font);
    preparedFonts.push(font);
  }
  for (const image of images) {
    signal?.throwIfAborted();
    const resource = {
      ...image,
      bytes: await drive(buildCanonicalByteArray(image.bytes, NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes)),
    };
    await prepareNativeSceneBinaryResourceHash('image', resource);
    preparedImages.push(resource);
  }
  signal?.throwIfAborted();
  return measureDevWork('agent.look.bundle-resources', () =>
    lookResourceBundle(preparedFonts, preparedImages, programs),
  );
}

/** Metadata is shared by persisted bundles and the in-process raster session. */
export function lookFontMetadata(face: LocalEditorFontFace) {
  return {
    id: `font:${JSON.stringify([face.family, face.weight, face.italic, face.subsetTag ?? null])}`,
    family: face.family,
    weight: face.weight,
    style: face.italic ? ('italic' as const) : ('normal' as const),
    ...(face.subsetTag === undefined ? {} : { subsetTag: face.subsetTag }),
    ...(face.isFallback ? { isFallback: true } : {}),
  };
}

async function fontResource(face: LocalEditorFontFace, drive: DriveBinary) {
  const bytes = face.prepareResourceBytes
    ? await face.prepareResourceBytes(drive)
    : (face.resourceBytes ?? await drive(buildCanonicalByteArray(
        face.bytes,
        NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
      )));
  return { ...lookFontMetadata(face), bytes };
}
