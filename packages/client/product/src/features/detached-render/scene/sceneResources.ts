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
import type { ScenePrograms } from './scenePrograms';
import type { LocalEditorFontFace } from './sceneFonts';

export type SceneImageSource = Omit<
  NativeSceneImageResourceV1,
  'bytes' | 'contentHash'
> & {
  readonly bytes: Uint8Array;
};

export function sceneResourceBundle(
  fonts: readonly Awaited<ReturnType<typeof fontResource>>[],
  images: readonly Omit<NativeSceneImageResourceV1, 'contentHash'>[],
  programs: ScenePrograms['programs'],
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

export async function prepareSceneResourceBundle(
  fonts: readonly LocalEditorFontFace[],
  images: readonly SceneImageSource[],
  programs: ScenePrograms['programs'],
  signal: AbortSignal | undefined,
) {
  const slices = signal
    ? abortableWriteSlices(signal)
    : MAIN_THREAD_WRITE_SLICES;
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
      bytes: await drive(
        buildCanonicalByteArray(
          image.bytes,
          NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        ),
      ),
    };
    await prepareNativeSceneBinaryResourceHash('image', resource);
    preparedImages.push(resource);
  }
  signal?.throwIfAborted();
  return measureDevWork('agent.look.bundle-resources', () =>
    sceneResourceBundle(preparedFonts, preparedImages, programs),
  );
}

/** Metadata is shared by persisted bundles and the in-process raster session. */
export function sceneFontMetadata(face: LocalEditorFontFace) {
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
    : (face.resourceBytes ??
      (await drive(
        buildCanonicalByteArray(
          face.bytes,
          NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes,
        ),
      )));
  return { ...sceneFontMetadata(face), bytes };
}
