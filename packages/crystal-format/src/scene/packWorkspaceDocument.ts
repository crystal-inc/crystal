import { computeImageHash } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  isSafeAssetKey,
  pack,
  type CrystalBundle,
} from '../container/container';
import { remapCrystalImageSources } from '../model/imageSources';
import type { CrystalDocument } from '../model/types';
import { print } from '../text/print';
import { collectAssets, referencedImageKeys } from './assets';

/** The document as one `.crystal` container. */
export async function packWorkspaceDocument(
  workspace: WorkspaceDoc,
  model: CrystalDocument,
  readVisibleImage?: (key: string) => Uint8Array | undefined,
): Promise<Uint8Array> {
  return pack(
    await bundleWorkspaceDocument(workspace, model, readVisibleImage),
  );
}

/**
 * What `pack` writes for the document: its text and the bytes of its images
 * and fonts, for a caller that packs them somewhere else.
 *
 * V1 names asset entries after their scene key. Give resolved URL/path images
 * portable names in the exported copy, leaving the editable source untouched.
 */
export async function bundleWorkspaceDocument(
  workspace: WorkspaceDoc,
  model: CrystalDocument,
  readVisibleImage?: (key: string) => Uint8Array | undefined,
): Promise<CrystalBundle> {
  const { images, fonts } = await collectAssets(
    workspace,
    model,
    readVisibleImage,
  );
  const linkedKeys = [...images.keys()].filter((key) => !isSafeAssetKey(key));
  if (!linkedKeys.length) return { text: print(model), images, fonts };

  const reserved = referencedImageKeys(model);
  const aliases = new Map<string, string>();
  const byDigest = new Map<string, string>();
  for (const key of linkedKeys) {
    const bytes = images.get(key)!;
    const digest = computeImageHash(bytes);
    let alias = byDigest.get(digest);
    if (!alias) {
      alias = digest;
      let suffix = 0;
      while (reserved.has(alias)) {
        const stored = images.get(alias);
        if (
          stored?.length === bytes.length &&
          computeImageHash(stored) === digest
        )
          break;
        alias = `embedded-${digest}-${++suffix}`;
      }
      reserved.add(alias);
      byDigest.set(digest, alias);
    }
    aliases.set(key, alias);
    images.delete(key);
    images.set(alias, bytes);
  }
  const nodes = new Map(model.nodes);
  for (const [id, node] of nodes)
    nodes.set(id, remapCrystalImageSources(node, aliases));
  return { text: print({ ...model, nodes }), images, fonts };
}
