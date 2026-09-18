import type { NativeSceneResourceBundleV2 } from '@repo/engine/serialization';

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
  extends SceneFontKeyV1,
    CandidateRenderFontResourceV1 {
  readonly bytes: Uint8Array;
}

export interface FrozenSceneImageResourceV1
  extends CandidateRenderImageResourceV1 {
  readonly bytes: Uint8Array;
}

export interface FrozenSceneResourceSourceV1 {
  readonly kind: 'frozen';
  getFont(key: SceneFontKeyV1): FrozenSceneFontResourceV1 | undefined;
  getFontById(id: string): FrozenSceneFontResourceV1 | undefined;
  getImage(id: string): FrozenSceneImageResourceV1 | undefined;
  listFonts(): readonly FrozenSceneFontResourceV1[];
  listImages(): readonly FrozenSceneImageResourceV1[];
}

function cloneFont(
  font: FrozenSceneFontResourceV1,
): FrozenSceneFontResourceV1 {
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
  bundle: NativeSceneResourceBundleV2,
): FrozenSceneResourceSourceV1 {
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
        ...(font.subsetTag === undefined
          ? {}
          : { subsetTag: font.subsetTag }),
        ...(font.isFallback ? { isFallback: true } : {}),
        bytes: new Uint8Array(font.bytes),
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
      bytes: new Uint8Array(image.bytes),
    }),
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
  };
  return Object.freeze(source);
}
