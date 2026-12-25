import type { WebImportLayerNode } from '@repo/api-contracts';
import { CaptureLimitError } from '../capture-host';
import { imageAssetCharacterLimit } from '../capture-limits';
import type {
  ExtractPageLayersDeps,
  PageLayerExtractionV1,
} from '../extract-page-layers';
import { MAX_SOURCE_FONT_FACES } from '../fonts/source-font-faces';

function walk(
  node: WebImportLayerNode,
  visit: (node: WebImportLayerNode) => void,
): void {
  visit(node);
  if (node.kind === 'frame')
    node.children.forEach((child) => walk(child, visit));
}

/** Admit a local extraction's referenced resources under the original aggregate budgets. */
export function mergeLocalCaptureResources(
  base: PageLayerExtractionV1,
  capture: PageLayerExtractionV1,
  deps: ExtractPageLayersDeps,
): void {
  const ids = new Map<string, string>();
  const existing = new Map(
    base.layerTree.assets.map((asset) => [asset.dataUrl, asset.id]),
  );
  let bytes = base.layerTree.assets.reduce(
    (sum, asset) => sum + asset.dataUrl.length,
    0,
  );
  const additions = [];
  const imageLimit = imageAssetCharacterLimit(deps.limits);
  for (const asset of capture.layerTree.assets) {
    let id = existing.get(asset.dataUrl);
    if (!id) {
      bytes += asset.dataUrl.length;
      if (bytes > imageLimit)
        throw new CaptureLimitError(
          'Local scene assets exceeded the aggregate capture budget',
        );
      id = `asset:${base.layerTree.assets.length + additions.length}`;
      existing.set(asset.dataUrl, id);
      additions.push({ ...asset, id });
    }
    ids.set(asset.id, id);
  }
  const faces = new Map(
    (base.sourceFontFaces ?? []).map((face) => [JSON.stringify(face), face]),
  );
  for (const face of capture.sourceFontFaces ?? [])
    faces.set(JSON.stringify(face), face);
  if (faces.size > MAX_SOURCE_FONT_FACES)
    throw new CaptureLimitError(
      'Local scene fonts exceeded the aggregate source face budget',
    );
  walk(capture.layerTree.root, (node) => {
    if (node.kind === 'image')
      node.assetId = ids.get(node.assetId) ?? node.assetId;
    for (const fill of node.fills)
      if (fill.type === 'image')
        fill.assetId = ids.get(fill.assetId) ?? fill.assetId;
  });
  base.layerTree.assets.push(...additions);
  base.sourceFontFaces = [...faces.values()];
  base.warnings.push(
    ...capture.warnings.slice(0, Math.max(0, 100 - base.warnings.length)),
  );
}
