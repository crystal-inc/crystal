import { isLinkedImageSource } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalBundle, CrystalFontAsset } from '../container/container';
import { visitCrystalImageSources } from '../model/imageSources';
import type { CrystalDocument } from '../model/types';

/** The design keeps image references even when their original bytes are unavailable. */
function imageKeys(doc: CrystalDocument, includeLinks: boolean): Set<string> {
  const keys = new Set<string>();
  for (const node of doc.nodes.values()) {
    visitCrystalImageSources(node, (source, kind) => {
      if (!source || source.startsWith('data:')) return;
      if (includeLinks || kind === 'paint' || !isLinkedImageSource(source))
        keys.add(source);
    });
  }
  return keys;
}

/** All external image references in the serialized document, including dormant overrides. */
export function referencedImageKeys(doc: CrystalDocument): Set<string> {
  return imageKeys(doc, true);
}

/** Collect available image originals from this design and all registered fonts. */
export async function collectAssets(
  workspace: WorkspaceDoc,
  doc: CrystalDocument,
  readVisibleImage?: (key: string) => Uint8Array | undefined,
): Promise<{ images: Map<string, Uint8Array>; fonts: CrystalFontAsset[] }> {
  const keys = [...referencedImageKeys(doc)];
  const loaded = await Promise.all(
    keys.map((key) => {
      if (readVisibleImage) {
        const held = workspace.getImage(key) ?? readVisibleImage(key);
        if (held) return held;
      }
      return workspace.loadImage(key);
    }),
  );
  const images = new Map<string, Uint8Array>();
  keys.forEach((key, index) => {
    const bytes = loaded[index];
    if (bytes) images.set(key, bytes);
  });
  return { images, fonts: [...workspace.getFonts()] };
}

/** Writes a bundle's images and fonts into the workspace's resource registries. */
export function restoreAssets(
  workspace: WorkspaceDoc,
  bundle: CrystalBundle,
  model?: CrystalDocument,
): readonly string[] {
  for (const [key, bytes] of bundle.images) workspace.addImage(key, bytes);
  for (const font of bundle.fonts) workspace.addFont(font);
  return model
    ? [...imageKeys(model, false)].filter((key) => !bundle.images.has(key))
    : [];
}
