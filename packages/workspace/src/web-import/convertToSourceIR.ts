/**
 * Lower a captured `WebImportLayerTree` into the shared, off-document
 * `SourceImportIR` (`@repo/engine/import`) that `finalizeSourceImport`
 * (`@repo/workspace`) commits into a workspace.
 *
 * This is the DELTA from `convertWebLayers`' `BaseNode[]` output to a validated,
 * content-addressed import graph, exactly the three things the IR adds:
 *
 *   1. **One page.** Web capture is always a single page (mirrors `.fig`'s
 *      per-canvas pages, one layer up). Named `'Page 1'` so a fresh-import
 *      workspace keeps its seeded default page name.
 *   2. **Content-addressed assets.** Each image NODE's inline data-URL is decoded
 *      to bytes, content-hashed with the SAME digest the doc image registry's
 *      other callers use (`computeImageHash`), and stored ONCE in `ir.assets`
 *      (`hash → bytes`); the node is recorded in `imageNodeAssets` (`nodeId →
 *      hash`). Byte-identical images collapse to one asset entry (the `Map` keys
 *      on the hash): dedup for free. The node KEEPS its `src` data-URL as the
 *      transitional render channel (see the `TODO(ImageComponent.imageHash)` in
 *      `finalizeSourceImport`); the staged registry copy is what a later
 *      component migration flips to.
 *   3. **Unified warnings.** `convertWebLayers` already emits typed, source-located
 *      `ImportWarning`s; this stage passes them through and ADDS the asset-staging
 *      diagnostics it discovers here; an image node whose `src` can't be decoded
 *      to bytes (malformed / undecodable data URL) or isn't a `data:` URL at all
 *      (e.g. a `blob:` src that doesn't survive capture) is reported as a typed,
 *      node-located `ImportWarning { nodeId, feature: 'asset', reason }` and its
 *      image is dropped, never silently skipped and never a crash.
 *
 * Background image fills reference their content hashes directly. The converter
 * stages their bytes beside the transitional image-node asset channel.
 */
import type { WebImportLayerTree } from '@repo/api-contracts';
import type { ImportWarning, SourceImportIR } from '@repo/engine/import';
import { stageImageNodeAssets } from '@repo/engine/import';
import {
  convertWebLayers,
  type ConvertWebLayersOptions,
} from './convertWebLayers';

/** Fresh-import workspaces keep their seeded default page name. */
const WEB_IMPORT_PAGE_NAME = 'Page 1';
/** Coarse designer-facing bucket for asset-resolution / decode failures. */
const ASSET_WARNING_FEATURE = 'asset';

export async function convertWebLayersToSourceIR(
  tree: WebImportLayerTree,
  options: ConvertWebLayersOptions = {},
): Promise<SourceImportIR> {
  const {
    nodes,
    rootIds,
    warnings,
    assets: fillAssets,
    fonts,
    codeRefs,
  } = await convertWebLayers(tree, options);
  // Start from the converter's typed diagnostics; asset-staging failures below
  // append to the SAME list so every loss surfaces through one channel.
  const allWarnings: ImportWarning[] = [...warnings];

  // Stage every image node's data-URL once (shared with the .fig importer). Each
  // staging failure becomes a typed, node-located ImportWarning here: a non-data
  // src (a `blob:` / `http:` URL gone post-capture) or an undecodable data URL is
  // dropped, never silently skipped and never a crash.
  const { assets, imageNodeAssets, failures } = stageImageNodeAssets(nodes);
  for (const [hash, bytes] of fillAssets) assets.set(hash, bytes);
  for (const failure of failures) {
    allWarnings.push({
      nodeId: failure.nodeId,
      feature: ASSET_WARNING_FEATURE,
      reason:
        failure.kind === 'non-data-url'
          ? `Image source could not be staged for "${failure.name}": unsupported "${failure.scheme}:" URL (expected a data: URL); blob URLs do not survive capture`
          : `Image data could not be decoded for "${failure.name}": ${failure.reason}`,
    });
  }

  return {
    pages: [
      {
        meta: { name: WEB_IMPORT_PAGE_NAME },
        nodes,
        rootIds,
        imageNodeAssets,
        ...(codeRefs.size ? { codeRefs } : {}),
      },
    ],
    assets,
    ...(fonts?.length ? { fonts } : {}),
    warnings: allWarnings,
  };
}
