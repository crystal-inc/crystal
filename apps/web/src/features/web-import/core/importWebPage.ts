/**
 * Import a live URL into a brand-new workspace.
 *
 * Orchestrates the v1 web-import flow: capture the URL → convert the layer tree
 * to engine nodes → drop them into a fresh `WorkspaceDoc`. Like the existing
 * import flow, each import spawns one new workspace (named after the URL host);
 * the caller navigates to the returned `workspaceId`.
 *
 * The capture step is injectable (`deps.render`) so tests run without a network
 * round-trip; production defaults to the typed oRPC capture client.
 */
import { WorkspaceDoc } from '@repo/workspace';
import type { CaptureResult, WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts';
import { convertWebLayers } from '@/features/web-import/convert';
import { renderWebLayers } from '@/features/web-import/api/captureClient';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';
import { addWebImportToTarget } from './addWebImportToTarget';

export interface ImportWebPageDeps {
  /** Capture a URL → full capture result. Defaults to the oRPC capture client. */
  render?: (url: string) => Promise<CaptureResult>;
}

export interface ImportWebPageResult {
  workspaceId: string;
  /** Use the returned doc immediately, or discard it and navigate to
   *  `workspaceId` to let the editor bootstrap reload it from persistence. */
  doc: WorkspaceDoc;
  /** Human-readable notes about anything imperfect about the import — the
   *  server's capture diagnostics merged with the client-side conversion
   *  fidelity warnings. Empty when the import was clean. */
  warnings: string[];
}

function workspaceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * Collect the distinct font families used by `kind: 'text'` nodes anywhere in
 * the captured tree. Mirrors the existing import flow's font sweep, but reads
 * the captured layer tree (which carries no weight, so callers default to 400)
 * rather than engine nodes.
 */
function collectFontFamilies(tree: WebImportLayerTree): string[] {
  const families = new Set<string>();
  const visit = (node: WebImportLayerNode): void => {
    if (node.kind === 'text') {
      const family = node.text.fontFamily.trim();
      if (family) families.add(family);
    }
    if (node.kind === 'frame') {
      for (const child of node.children) visit(child);
    }
  };
  visit(tree.root);
  return [...families];
}

export async function importWebPage(
  url: string,
  deps: ImportWebPageDeps = {},
): Promise<ImportWebPageResult> {
  const render = deps.render ?? renderWebLayers;

  const result = await render(url);
  const { nodes, rootIds, warnings: convertWarnings } = convertWebLayers(result.layerTree);

  // Fire-and-forget: load the Google fonts the page used so PixiJS renders the
  // imported text in the right typeface instead of a fallback. The web text
  // schema carries no weight, so default to 400. Never block the import on a
  // font network round-trip.
  for (const family of collectFontFamilies(result.layerTree)) {
    loadGoogleFont(family, [400]);
  }

  const workspaceId = crypto.randomUUID();
  const doc = await WorkspaceDoc.open({
    workspaceId,
    workspaceName: workspaceNameFromUrl(url),
  });

  const page = doc.getPages()[0]!;
  await addWebImportToTarget({ nodes, rootIds, warnings: convertWarnings }, { doc, pageId: page.id });

  // Server diagnostics first (they describe the capture), then the client-side
  // conversion fidelity warnings.
  const warnings = [...result.warnings.map((w) => w.message), ...convertWarnings];

  return { workspaceId, doc, warnings };
}
