import {
  collectAssets,
  fromWorkspace,
  pack,
  print,
} from '@repo/crystal-format';
import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';

export function crystalFileName(workspaceName: string): string {
  const base =
    workspaceName.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'Untitled';
  return `${base}.crystal`;
}

export async function exportCrystalDocument(
  doc: WorkspaceDoc,
  name: string,
): Promise<SaveResult> {
  await doc.flushPersistence();
  await awaitWorkspaceActionsIdle(doc);
  await doc.flushPersistence();
  const model = fromWorkspace(doc);
  const assets = await collectAssets(doc, model);
  const bytes = pack({
    text: print(model),
    images: assets.images,
    fonts: assets.fonts,
  });
  return saveFile(bytes, crystalFileName(name), 'application/zip');
}

/**
 * Dashboard export borrows the captured origin and drains its durable writes.
 * Hosted access and export permission are checked by the same current account.
 */
export async function exportCrystalWorkspace(
  ref: WorkspaceRef,
  name: string,
  documents: WorkspaceDocumentService,
): Promise<SaveResult> {
  const opened = await documents.open(ref, new AbortController().signal);
  try {
    await documents.assertCanExport(ref);
    await opened.doc.flushPersistence();
    await awaitWorkspaceActionsIdle(opened.doc);
    await opened.doc.flushPersistence();
    const model = fromWorkspace(opened.doc),
      assets = await collectAssets(opened.doc, model);
    const bytes = pack({
      text: print(model),
      images: assets.images,
      fonts: assets.fonts,
    });
    await documents.assertCanExport(ref);
    return await saveFile(bytes, crystalFileName(name), 'application/zip');
  } finally {
    await opened.close();
  }
}
