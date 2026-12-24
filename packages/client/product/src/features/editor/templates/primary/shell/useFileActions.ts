import {
  exportCrystalDocument,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { requestDocumentPages } from '@/features/editor/core/editor-tabs/documentPagesRequest';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';

/** What the menus on the open file's name do, in the titlebar and in the sidebar. */
export function useFileActions(doc: WorkspaceDoc, name: string) {
  const documents = useOptionalWorkspaceDocumentService();
  return {
    showPages: requestDocumentPages,
    exportFile: () => {
      // A failed save is reported by `saveFile`, a cancelled one needs no
      // word; only a throw before it reaches here.
      const ref = getWorkspaceDocumentRef(doc);
      const exported =
        ref && documents
          ? exportCrystalWorkspace(ref, name, documents)
          : exportCrystalDocument(doc, name);
      void exported.catch((error: unknown) => {
        console.error('.crystal export error:', error);
        notify("Couldn't export workspace. Try again.", { severity: 'error' });
      });
    },
  };
}
