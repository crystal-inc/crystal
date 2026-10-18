import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalBundle, CrystalFontAsset } from '../container/container';
import type { CrystalAttrValue, CrystalDocument } from '../model/types';

/** Image keys referenced by `Image.src` and by image paints inside `fill` / `stroke` JSON. */
function referencedImageKeys(doc: CrystalDocument): Set<string> {
  const keys = new Set<string>();
  const scan = (value: CrystalAttrValue): void => {
    if (Array.isArray(value)) {
      for (const item of value) scan(item);
      return;
    }
    if (value !== null && typeof value === 'object') {
      const record = value as Record<string, CrystalAttrValue>;
      if (record.type === 'image' && typeof record.imageHash === 'string') keys.add(record.imageHash);
      for (const nested of Object.values(record)) scan(nested);
    }
  };
  for (const node of doc.nodes.values()) {
    if (typeof node.attrs.src === 'string') keys.add(node.attrs.src);
    if (node.attrs.fill !== undefined) scan(node.attrs.fill);
    if (node.attrs.stroke !== undefined) scan(node.attrs.stroke);
  }
  return keys;
}

/**
 * Every asset a `.crystal` container needs to be self-contained: images
 * actually referenced by the document (an `Image` node's `src`, or an image
 * paint nested inside a `fill`/`stroke` JSON array) plus every font
 * registered on the workspace — fonts have no scene-graph reference to scan,
 * so all of them travel with the document.
 */
export async function collectAssets(
  workspace: WorkspaceDoc,
  doc: CrystalDocument,
): Promise<{ images: Map<string, Uint8Array>; fonts: CrystalFontAsset[] }> {
  // Async: an image may live outside the document and have to be fetched.
  const images = new Map<string, Uint8Array>();
  const keys = [...referencedImageKeys(doc)];
  const loaded = await Promise.all(keys.map((key) => workspace.loadImage(key)));
  keys.forEach((key, index) => {
    const bytes = loaded[index];
    if (bytes) images.set(key, bytes);
  });
  const fonts: CrystalFontAsset[] = workspace
    .getFonts()
    .map((font) => ({ id: font.id, family: font.family, weight: font.weight, italic: font.italic, bytes: font.bytes }));
  return { images, fonts };
}

/** Writes a bundle's images and fonts into the workspace's resource registries. */
export function restoreAssets(workspace: WorkspaceDoc, bundle: CrystalBundle): void {
  for (const [key, bytes] of bundle.images) workspace.addImage(key, bytes);
  for (const font of bundle.fonts) {
    workspace.addFont({ id: font.id, family: font.family, weight: font.weight, italic: font.italic, bytes: font.bytes });
  }
}
