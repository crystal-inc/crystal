import { useMountEffect } from '@repo/shared/react';
import { useEditorTabsOwner } from './useEditorTabs';
import { useCanvasPorts } from './useCanvasState';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from '../workspace/WorkspaceDocContext';
import { persistWorkspaceRef } from '@/features/workspace-runtime/storedWorkspaceRef';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { editorStorage, EDITOR_STORAGE_KEYS } from '../storage/editorStorage';
import { editorTabWorkspaceKey } from '../editor-tabs/editorTabs';

/** Reconcile only the document whose authenticated editor is actually ready. */
export function useEditorTabsBinding() {
  const { controller } = useEditorTabsOwner();
  const ports = useCanvasPorts();
  const doc = useWorkspaceDoc();
  const ref =
    useOptionalWorkspaceDocumentBinding()?.ref ?? getWorkspaceDocumentRef(doc);
  const reference = ref ? persistWorkspaceRef(ref) : undefined;
  const identity = useWorkspaceViewIdentity();
  useMountEffect(() => {
    if (reference?.origin.kind === 'hosted')
      controller.adoptLegacyWorkspace(doc.id, reference);
    // Pages follow the foreground document: another document's pages leave.
    const context = controller.getSnapshot();
    if (
      (context.contextWorkspaceKey ?? context.contextWorkspaceId) !==
      identity.key
    ) {
      const foreign = context.tabs.filter(
        (tab) => editorTabWorkspaceKey(tab.resource) !== identity.key,
      );
      if (foreign.length) controller.close(foreign.map((tab) => tab.id));
    }
    // Only a page a user works on becomes a tab or the active page; a saved
    // library page (an internal one) falls back to the first user page.
    const userPage = (id: string) =>
      doc.getUserPages().find((page) => page.id === id);
    const restoredActive = ports.page.getState().activePageId;
    if (restoredActive !== null && !userPage(restoredActive))
      ports.page.getState().setActivePageId(doc.getUserPages()[0]?.id ?? null);
    const initial = controller.getSnapshot();
    const activeTab = initial.tabs.find(
      (tab) => tab.id === initial.activeTabId,
    );
    const target = activeTab?.resource;
    // The tab strip opens the file where Main does: on its first page.
    const firstPage = doc.getUserPages()[0];
    if (
      target &&
      editorTabWorkspaceKey(target) === identity.key &&
      userPage(target.pageId)
    ) {
      if (firstPage) ports.page.getState().setActivePageId(firstPage.id);
      if (firstPage && target.pageId !== firstPage.id)
        controller.open(
          {
            kind: 'canvas',
            workspaceId: doc.id,
            pageId: firstPage.id,
            reference,
          },
          firstPage.name,
        );
    }
    if (initial.tabs.length === 0) {
      const legacy = editorStorage.get<Record<string, unknown>>(
        EDITOR_STORAGE_KEYS.openPageTabs,
        {},
      );
      const candidate =
        reference?.origin.kind === 'local' ? undefined : legacy[doc.id];
      const ids: unknown[] | null = Array.isArray(candidate) ? candidate : null;
      for (const page of doc.getUserPages()) {
        if (ids === null || ids.includes(page.id))
          controller.open(
            { kind: 'canvas', workspaceId: doc.id, pageId: page.id, reference },
            page.name,
          );
      }
      if (firstPage) {
        ports.page.getState().setActivePageId(firstPage.id);
        controller.open(
          {
            kind: 'canvas',
            workspaceId: doc.id,
            pageId: firstPage.id,
            reference,
          },
          firstPage.name,
        );
      }
    } else if (
      (initial.contextWorkspaceKey ?? initial.contextWorkspaceId) !==
        identity.key ||
      (target && !userPage(target.pageId))
    ) {
      if (firstPage) {
        controller.open(
          {
            kind: 'canvas',
            workspaceId: doc.id,
            pageId: firstPage.id,
            reference,
          },
          firstPage.name,
        );
        ports.page.getState().setActivePageId(firstPage.id);
      }
    }
    const update = () => {
      controller.updateWorkspace(
        doc.id,
        doc.getUserPages(),
        undefined,
        reference,
      );
      controller.ensurePages(doc.id, doc.getUserPages(), reference);
    };
    update();
    const releasePages = doc.subscribePages(update);
    const releaseActive = ports.page.subscribe((next, previous) => {
      if (!next.activePageId || next.activePageId === previous.activePageId)
        return;
      const page = userPage(next.activePageId);
      if (page) {
        controller.open(
          { kind: 'canvas', workspaceId: doc.id, pageId: page.id, reference },
          page.name,
        );
      }
    });
    return () => {
      releasePages();
      releaseActive();
    };
  });
}
