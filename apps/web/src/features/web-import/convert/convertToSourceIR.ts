/**
 * Lower a captured `WebImportLayerTree` into the shared, off-document
 * `SourceImportIR` (`@repo/engine/import`) that `finalizeSourceImport`
 * (`@repo/workspace`) commits into a workspace.
 *
 * This is the DELTA from `convertWebLayers`' `BaseNode[]` output to a validated,
 * content-addressed import graph — exactly the three things the IR adds:
 *
 *   1. **One page.** Web capture is always a single page (mirrors `.fig`'s
 *      per-canvas pages, one layer up). Named `'Page 1'` so a fresh-import
 *      workspace keeps its seeded default page name.
 *   2. **Content-addressed assets.** Each image NODE's inline data-URL is decoded
 *      to bytes, content-hashed with the SAME digest the doc image registry's
 *      other callers use (`computeImageHash`), and stored ONCE in `ir.assets`
 *      (`hash → bytes`); the node is recorded in `imageNodeAssets` (`nodeId →
 *      hash`). Byte-identical images collapse to one asset entry (the `Map` keys
 *      on the hash) — dedup for free. The node KEEPS its `src` data-URL as the
 *      transitional render channel (see the `TODO(ImageComponent.imageHash)` in
 *      `finalizeSourceImport`); the staged registry copy is what a later
 *      component migration flips to.
 *   3. **Unified warnings.** `convertWebLayers` already emits typed, source-located
 *      `ImportWarning`s; this stage passes them through and ADDS the asset-staging
 *      diagnostics it discovers here — an image node whose `src` can't be decoded
 *      to bytes (malformed / undecodable data URL) or isn't a `data:` URL at all
 *      (e.g. a `blob:` src that doesn't survive capture) is reported as a typed,
 *      node-located `ImportWarning { nodeId, feature: 'asset', reason }` and its
 *      image is dropped, never silently skipped and never a crash.
 *
 * Image FILLS are not produced by web import (a background image is promoted to
 * an image NODE by the converter), so all captured images ride the
 * `imageNodeAssets` channel.
 */
import type { WebImportLayerTree } from '@repo/api-contracts';
import type { ImportWarning, SourceImportIR } from '@repo/engine/import';
import { computeImageHash } from '@/features/plugin-host/core/ports/imageHash';
import { decodeDataUrl } from '@/shared/utils/dataUrl';
import { convertWebLayers } from './convertWebLayers';

/** Fresh-import workspaces keep their seeded default page name. */
const WEB_IMPORT_PAGE_NAME = 'Page 1';
/** Coarse designer-facing bucket for asset-resolution / decode failures. */
const ASSET_WARNING_FEATURE = 'asset';

export async function convertWebLayersToSourceIR(
  tree: WebImportLayerTree,
): Promise<SourceImportIR> {
  const { nodes, rootIds, warnings } = await convertWebLayers(tree);
  // Start from the converter's typed diagnostics; asset-staging failures below
  // append to the SAME list so every loss surfaces through one channel.
  const allWarnings: ImportWarning[] = [...warnings];

  const assets = new Map<string, Uint8Array>();
  const imageNodeAssets = new Map<string, string>();
  for (const node of nodes) {
    const src = node.components.image?.src;
    if (!src) continue;
    if (!src.startsWith('data:')) {
      // A non-`data:` src (a `blob:` / `http:` URL) can't be resolved to bytes
      // post-capture — the referenced blob is long gone. Report it, drop the image.
      const scheme = src.slice(0, src.indexOf(':')) || 'unknown';
      allWarnings.push({
        nodeId: node.id,
        feature: ASSET_WARNING_FEATURE,
        reason: `Image source could not be staged for "${node.name}" — unsupported "${scheme}:" URL (expected a data: URL); blob URLs do not survive capture`,
      });
      continue;
    }
    const decoded = decodeDataUrl(src);
    if (!decoded.ok) {
      // Malformed / undecodable data URL — `decodeDataUrl` never throws, so a bad
      // base64 payload can't crash the whole import. Drop the image, report why.
      allWarnings.push({
        nodeId: node.id,
        feature: ASSET_WARNING_FEATURE,
        reason: `Image data could not be decoded for "${node.name}" — ${decoded.reason}`,
      });
      continue;
    }
    const hash = computeImageHash(decoded.bytes);
    assets.set(hash, decoded.bytes); // identical bytes collapse to ONE entry (keyed on hash)
    imageNodeAssets.set(node.id, hash);
  }

  return {
    pages: [{ meta: { name: WEB_IMPORT_PAGE_NAME }, nodes, rootIds, imageNodeAssets }],
    assets,
    warnings: allWarnings,
  };
}
