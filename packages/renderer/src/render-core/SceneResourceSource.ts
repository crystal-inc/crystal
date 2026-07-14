import type { NativeSceneResourceBundleV1 } from '@repo/engine/serialization';
import {
  getAllRegistered,
  onFontRegistered,
  type RegisteredFont,
} from '../shapes/text/harfbuzzjs/fontRegistry';
import {
  ensureAssetLoaded,
  getAllRegisteredAssets,
  onAssetRegistered,
  type RegisteredAsset,
} from './assetRegistry';

export interface SceneFontKey {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
}

export interface SceneFontResource extends SceneFontKey {
  readonly id: string;
  readonly bytes: Uint8Array;
}

export interface SceneAssetResource {
  readonly id: string;
  readonly bytes: Uint8Array;
}

export interface SceneResourceSourceBase {
  readonly kind: 'product' | 'frozen';
  getFont(key: SceneFontKey): SceneFontResource | undefined;
  getAsset(id: string): SceneAssetResource | undefined;
  listFonts(): readonly SceneFontResource[];
  listAssets(): readonly SceneAssetResource[];
  subscribeFonts(listener: (font: SceneFontResource) => void): () => void;
  subscribeAssets(listener: (asset: SceneAssetResource) => void): () => void;
}

/** Live-registry source used by today's product renderer. */
export interface ProductSceneResourceSource extends SceneResourceSourceBase {
  readonly kind: 'product';
  acquireAsset(id: string): Promise<void>;
}

/** Owned bundle source used by isolated parity/raster work. It cannot fetch. */
export interface FrozenSceneResourceSource extends SceneResourceSourceBase {
  readonly kind: 'frozen';
}

export type SceneResourceSource =
  | ProductSceneResourceSource
  | FrozenSceneResourceSource;

function fontId(font: Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'hash' | 'subsetTag'>): string {
  return `${font.family}|${font.weight}|${font.italic ? 'italic' : 'normal'}|${font.subsetTag ?? font.hash}`;
}

function productFont(font: RegisteredFont): SceneFontResource {
  return {
    id: fontId(font),
    family: font.family,
    weight: font.weight,
    italic: font.italic,
    bytes: Uint8Array.from(new Uint8Array(font.buffer)),
  };
}

function productAsset(asset: RegisteredAsset): SceneAssetResource {
  return { id: asset.src, bytes: Uint8Array.from(asset.bytes) };
}

export function createProductSceneResourceSource(): ProductSceneResourceSource {
  return {
    kind: 'product',
    getFont: (key) => {
      const found = getAllRegistered().find((font) =>
        font.family === key.family && font.weight === key.weight && font.italic === key.italic,
      );
      return found ? productFont(found) : undefined;
    },
    getAsset: (id) => {
      const found = getAllRegisteredAssets().find((asset) => asset.src === id);
      return found ? productAsset(found) : undefined;
    },
    listFonts: () => getAllRegistered().map(productFont),
    listAssets: () => getAllRegisteredAssets().map(productAsset),
    subscribeFonts: (listener) => onFontRegistered((font) => listener(productFont(font))),
    subscribeAssets: (listener) => onAssetRegistered((asset) => listener(productAsset(asset))),
    acquireAsset: ensureAssetLoaded,
  };
}

function copyBytes(bytes: readonly number[]): Uint8Array {
  return Uint8Array.from(bytes);
}

function copyFont(font: SceneFontResource): SceneFontResource {
  return {
    id: font.id,
    family: font.family,
    weight: font.weight,
    italic: font.italic,
    bytes: Uint8Array.from(font.bytes),
  };
}

function copyAsset(asset: SceneAssetResource): SceneAssetResource {
  return { id: asset.id, bytes: Uint8Array.from(asset.bytes) };
}

export function createFrozenSceneResourceSource(
  bundle: NativeSceneResourceBundleV1,
): FrozenSceneResourceSource {
  const fonts = bundle.fonts.map((font): SceneFontResource => ({
    id: font.id,
    family: font.family,
    weight: font.weight,
    italic: font.style === 'italic',
    bytes: copyBytes(font.bytes),
  }));
  const assets = bundle.images.map((asset): SceneAssetResource => ({
    id: asset.id,
    bytes: copyBytes(asset.bytes),
  }));
  const fontsById = new Map(fonts.map((font) => [
    `${font.family}\u0000${font.weight}\u0000${font.italic ? 1 : 0}`,
    font,
  ]));
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));
  const noSubscription = (): (() => void) => () => {};
  return {
    kind: 'frozen',
    getFont: (key) => {
      const font = fontsById.get(`${key.family}\u0000${key.weight}\u0000${key.italic ? 1 : 0}`);
      return font ? copyFont(font) : undefined;
    },
    getAsset: (id) => {
      const asset = assetsById.get(id);
      return asset ? copyAsset(asset) : undefined;
    },
    listFonts: () => fonts.map(copyFont),
    listAssets: () => assets.map(copyAsset),
    subscribeFonts: noSubscription,
    subscribeAssets: noSubscription,
  };
}

export const defaultSceneResourceSource = createProductSceneResourceSource();
