import { collectAssets, fromWorkspace, pack, print } from '@repo/crystal-format';
import { WorkspaceDoc } from '@repo/workspace';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';

export function crystalFileName(workspaceName: string): string {
  const base = workspaceName.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled';
  return `${base}.crystal`;
}

export async function exportCrystalDocument(doc: WorkspaceDoc, name: string): Promise<SaveResult> {
  const model = fromWorkspace(doc);
  const assets = collectAssets(doc, model);
  const bytes = pack({ text: print(model), images: assets.images, fonts: assets.fonts });
  return saveFile(bytes, crystalFileName(name), 'application/zip');
}

/** Dashboard export: the document is not open in an editor, so borrow it from the pool and give it back. */
export async function exportCrystalWorkspace(workspaceId: string, name: string): Promise<SaveResult> {
  const doc = await WorkspaceDoc.open({ workspaceId, workspaceName: name });
  try {
    return await exportCrystalDocument(doc, name);
  } finally {
    await doc.destroy();
  }
}
