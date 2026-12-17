import { fromWorkspace, packWorkspaceDocument } from '@repo/crystal-format';
import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';
import { safeFileName } from '@/shared/utils/safeFileName';

export function crystalFileName(workspaceName: string): string {
  return safeFileName(workspaceName, '.crystal', 'Untitled');
}

async function packOpenDocument(doc: WorkspaceDoc): Promise<Uint8Array> {
  await doc.flushPersistence();
  await awaitWorkspaceActionsIdle(doc);
  await doc.flushPersistence();
  const owner = mainCanvasSession.read();
  const views =
    owner?.space.getViews().flatMap((view) => {
      const session = view.canvasSession?.();
      return session?.document === doc ? [session] : [];
    }) ?? [];
  return packWorkspaceDocument(doc, fromWorkspace(doc), (key) => {
    if (mainCanvasSession.read() !== owner) return undefined;
    for (const session of views) {
      if (!session.binding.isCurrent()) continue;
      const bytes = session.getEngine()?.getLoadedImageBytes?.(key);
      if (bytes) return bytes;
    }
    return undefined;
  });
}

export async function exportCrystalDocument(
  doc: WorkspaceDoc,
  name: string,
): Promise<SaveResult> {
  const bytes = await packOpenDocument(doc);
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
    const bytes = await packOpenDocument(opened.doc);
    await documents.assertCanExport(ref);
    return await saveFile(bytes, crystalFileName(name), 'application/zip');
  } finally {
    await opened.close();
  }
}
