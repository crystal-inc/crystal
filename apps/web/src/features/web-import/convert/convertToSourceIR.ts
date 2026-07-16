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
 *   3. **Unified warnings.** `convertWebLayers`' `string[]` warnings normalize UP
 *      to the IR's `ImportWarning { feature, reason }` — the one shape every
 *      importer converges on.
 *
 * Image FILLS are not produced by web import (a background image is promoted to
 * an image NODE by the converter), so all captured images ride the
 * `imageNodeAssets` channel.
 */
import type { WebImportLayerTree } from '@repo/api-contracts';
import type { ImportWarning, SourceImportIR } from '@repo/engine/import';
import { computeImageHash } from '@/features/plugin-host/core/ports/imageHash';
import { convertWebLayers } from './convertWebLayers';

/** Fresh-import workspaces keep their seeded default page name. */
const WEB_IMPORT_PAGE_NAME = 'Page 1';
/** Coarse designer-facing bucket for every web-import fidelity loss. */
const WEB_IMPORT_WARNING_FEATURE = 'Web import';

export async function convertWebLayersToSourceIR(
  tree: WebImportLayerTree,
): Promise<SourceImportIR> {
  const { nodes, rootIds, warnings } = await convertWebLayers(tree);

  const assets = new Map<string, Uint8Array>();
  const imageNodeAssets = new Map<string, string>();
  for (const node of nodes) {
    const src = node.components.image?.src;
    if (!src || !src.startsWith('data:')) continue;
    const bytes = decodeDataUrl(src);
    if (!bytes) continue; // malformed data URL — the node keeps its src + renders from it
    const hash = computeImageHash(bytes);
    assets.set(hash, bytes); // identical bytes collapse to ONE entry (keyed on hash)
    imageNodeAssets.set(node.id, hash);
  }

  return {
    pages: [{ meta: { name: WEB_IMPORT_PAGE_NAME }, nodes, rootIds, imageNodeAssets }],
    assets,
    warnings: warnings.map(
      (reason): ImportWarning => ({ feature: WEB_IMPORT_WARNING_FEATURE, reason }),
    ),
  };
}

/**
 * Decode a `data:` URL body to raw bytes — base64 (`;base64,`) or a
 * percent-encoded text body. Returns null on a malformed URL (no comma).
 */
function decodeDataUrl(src: string): Uint8Array | null {
  const comma = src.indexOf(',');
  if (comma === -1) return null;
  const meta = src.slice(5, comma); // after "data:"
  const body = src.slice(comma + 1);
  if (meta.includes('base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const decoded = decodeURIComponent(body);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
