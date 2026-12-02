import {
  decodeNativeSceneResourceBundle,
  type NativeSceneResourceBundleV2,
} from '@repo/engine/serialization';

import type { ProgramDefinition } from '@repo/paint';
import { copyCanonicalBytes } from '@repo/shared';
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
    )
    .sort(compareFonts);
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
  const programs: readonly ProgramDefinition[] = (input.programs ?? []).map(
    ({ contentHash: _contentHash, ...program }) =>
      structuredClone(program) as ProgramDefinition,
  );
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
        programs.map((program) => structuredClone(program) as ProgramDefinition),
      ),
  };
  Object.freeze(source);
  verifiedSources.add(source);
  return source;
}
