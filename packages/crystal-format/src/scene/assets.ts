import { imageBodyUse } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CrystalBundle, CrystalFontAsset } from '../container/container';
import { visitCrystalImageSources } from '../model/imageSources';
import type { CrystalDocument } from '../model/types';

function visitExternalImages(
  doc: CrystalDocument,
  visit: Parameters<typeof visitCrystalImageSources>[1],
): void {
  for (const node of doc.nodes.values())
    visitCrystalImageSources(node, (source, kind) => {
      if (source && !source.startsWith('data:')) visit(source, kind);
    });
}

/** All external image references in the serialized document, including dormant overrides. */
export function referencedImageKeys(doc: CrystalDocument): Set<string> {
  const keys = new Set<string>();
  visitExternalImages(doc, (key) => keys.add(key));
  return keys;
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

/**
 * The image references a design names that its bundle lacks: `missing` ones
 * the design needs, `linked` ones it only links to. Pure, so it can be planned
 * where the parsed design is (a background task) and applied without it.
 */
export interface AssetRestorePlan {
  readonly missing: readonly string[];
  readonly linked: readonly string[];
}

export function planAssetRestore(
  images: ReadonlyMap<string, Uint8Array> | ReadonlySet<string>,
  model: CrystalDocument,
): AssetRestorePlan {
  const missing = new Set<string>();
  const linked = new Set<string>();
  visitExternalImages(model, (key, kind) => {
    if (images.has(key)) return;
    (imageBodyUse(key, kind) === 'linked' ? linked : missing).add(key);
  });
  return { missing: [...missing], linked: [...linked] };
}

/** Writes a bundle's images and fonts, and records a plan's absent images as placeholders. */
export function applyAssetRestore(
  workspace: WorkspaceDoc,
  bundle: Pick<CrystalBundle, 'images' | 'fonts'>,
  plan?: AssetRestorePlan,
): readonly string[] {
  for (const [key, bytes] of bundle.images) workspace.addImage(key, bytes);
  for (const font of bundle.fonts) workspace.addFont(font);
  return recordMissingAssets(workspace, plan);
}

export function recordMissingAssets(
  workspace: WorkspaceDoc,
  plan?: AssetRestorePlan,
): readonly string[] {
  if (!plan) return [];
  workspace.recordImportedImagePlaceholders(new Set(plan.missing), 'required');
  workspace.recordImportedImagePlaceholders(new Set(plan.linked), 'linked');
  return plan.missing;
}

/** Writes a bundle's images and fonts into the workspace's resource registries. */
export function restoreAssets(
  workspace: WorkspaceDoc,
  bundle: CrystalBundle,
  model?: CrystalDocument,
): readonly string[] {
  return applyAssetRestore(
    workspace,
    bundle,
    model ? planAssetRestore(bundle.images, model) : undefined,
  );
}
