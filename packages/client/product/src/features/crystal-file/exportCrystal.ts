import { collectAssets, fromWorkspace, pack, print } from '@repo/crystal-format';
import { WorkspaceDoc } from '@repo/workspace';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';

/**
 * An export refused before anything was saved. `'not-local'`: this device
 * holds no copy of the workspace yet, so there is nothing of its own to export.
 */
export class CrystalExportError extends Error {
  readonly code: 'not-local';

  constructor(code: 'not-local', message: string) {
    super(message);
    this.name = 'CrystalExportError';
    this.code = code;
  }
}

export function crystalFileName(workspaceName: string): string {
  const base = workspaceName.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled';
  return `${base}.crystal`;
}

export async function exportCrystalDocument(doc: WorkspaceDoc, name: string): Promise<SaveResult> {
  const model = fromWorkspace(doc);
  const assets = await collectAssets(doc, model);
  const bytes = pack({ text: print(model), images: assets.images, fonts: assets.fonts });
  return saveFile(bytes, crystalFileName(name), 'application/zip');
}

/**
 * Dashboard export: the document is not open in an editor, so borrow it from
 * the pool and give it back. It never seeds — a workspace this device has not
 * opened yet has no local copy, and a seed written here would later merge into
 * the server's document — so such a workspace is refused instead.
 */
export async function exportCrystalWorkspace(workspaceId: string, name: string): Promise<SaveResult> {
  const doc = await WorkspaceDoc.open({
    workspaceId,
    workspaceName: name,
    onFreshDocument: async () => 'await-authority',
  });
  try {
    if (doc.isAwaitingAuthority()) {
      throw new CrystalExportError('not-local', `Workspace ${workspaceId} has no local copy to export`);
    }
    return await exportCrystalDocument(doc, name);
  } finally {
    await doc.destroy();
  }
}
