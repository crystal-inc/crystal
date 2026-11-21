import {
  collectImagePaintSources,
  imageOverrideSources,
} from '@repo/engine/nodes';
import { instanceOverrideImageUses, type WorkspaceDoc } from '@repo/workspace';
import type { CrystalBundle, CrystalFontAsset } from '../container/container';
import type { CrystalDocument } from '../model/types';

/** Map of the file's external references and whether each needs a body.
 * Only an authored override on a confirmed dormant layer can omit one. */
function imageReferences(doc: CrystalDocument, workspace?: WorkspaceDoc) {
  const required = new Map<string, boolean>();
  for (const node of doc.nodes.values()) {
    const { overrides, ...attrs } = node.attrs;
    const own: string[] = [];
    if (typeof attrs.src === 'string' && attrs.src) own.push(attrs.src);
    collectImagePaintSources(attrs, own);
    collectImagePaintSources(node.text, own);
    for (const source of own)
      if (!source.startsWith('data:')) required.set(source, true);

    if (!Array.isArray(overrides) || !overrides.length) continue;
    const page = workspace?.getPage(node.pageId);
    const instance = page?.sceneGraph.getNode(node.id);
    const uses =
      workspace && page && instance
        ? instanceOverrideImageUses(
            instance,
            page.sceneGraph,
            page.id,
            workspace.componentIndex,
          )
        : undefined;
    for (const override of overrides) {
      for (const key of imageOverrideSources(override)) {
        if (!key.startsWith('data:') && !required.get(key))
          required.set(key, uses?.get(key) !== 'dormant');
      }
    }
  }
  return required;
}

/** All external image references in the serialized document, including dormant overrides. */
export function referencedImageKeys(doc: CrystalDocument): Set<string> {
  return new Set(imageReferences(doc).keys());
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
  const references = imageReferences(doc, workspace);
  // A stored body or relocation marker is owned data, including on a dormant layer.
  for (const [key, required] of references) {
    if (!required && workspace.hasImage(key)) references.set(key, true);
  }
  const keys = [...references.keys()];
  const loaded = await Promise.all(keys.map((key) => workspace.loadImage(key)));
  keys.forEach((key, index) => {
    const bytes = loaded[index];
    if (bytes) images.set(key, bytes);
    else if (references.get(key))
      throw new Error(`Image '${key}' is unavailable for .crystal export`);
  });
  const fonts: CrystalFontAsset[] = [...workspace.getFonts()];
  return { images, fonts };
}

/** Writes a bundle's images and fonts into the workspace's resource registries. */
export function restoreAssets(
  workspace: WorkspaceDoc,
  bundle: CrystalBundle,
  model?: CrystalDocument,
): readonly string[] {
  for (const [key, bytes] of bundle.images) workspace.addImage(key, bytes);
  for (const font of bundle.fonts) {
    workspace.addFont(font);
  }
  if (!model) return [];
  return [...referencedImageKeys(model)].filter(
    (key) => !bundle.images.has(key),
  );
}
