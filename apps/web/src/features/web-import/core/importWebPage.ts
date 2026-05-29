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
import type { WebImportLayerTree } from '@repo/api-contracts';
import { convertWebLayers } from '@/features/web-import/convert';
import { renderWebLayers } from '@/features/web-import/api/captureClient';
import { addWebImportToTarget } from './addWebImportToTarget';

export interface ImportWebPageDeps {
  /** Capture a URL → normalized layer tree. Defaults to the oRPC capture client. */
  render?: (url: string) => Promise<WebImportLayerTree>;
}

export interface ImportWebPageResult {
  workspaceId: string;
  /** Use the returned doc immediately, or discard it and navigate to
   *  `workspaceId` to let the editor bootstrap reload it from persistence. */
  doc: WorkspaceDoc;
}

function workspaceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export async function importWebPage(
  url: string,
  deps: ImportWebPageDeps = {},
): Promise<ImportWebPageResult> {
  const render = deps.render ?? renderWebLayers;

  const tree = await render(url);
  const result = convertWebLayers(tree);

  const workspaceId = crypto.randomUUID();
  const doc = await WorkspaceDoc.open({
    workspaceId,
    workspaceName: workspaceNameFromUrl(url),
  });

  const page = doc.getPages()[0]!;
  await addWebImportToTarget(result, { doc, pageId: page.id });

  return { workspaceId, doc };
}
