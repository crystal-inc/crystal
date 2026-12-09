import { useEditorSpace } from '../workspace/EditorSpaceContext';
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
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  isPanelSpace,
  mainViewResource,
} from '../editor-tabs/editorTabs';
import { mainOpeningPageId } from '../workspace/mainOpening';

/** Reconcile only the document whose authenticated editor is actually ready. */
export function useEditorTabsBinding() {
  const { controller } = useEditorTabsOwner();
  const ports = useCanvasPorts();
  const doc = useWorkspaceDoc();
  const editor = useEditorSpace();
  const ref =
    useOptionalWorkspaceDocumentBinding()?.ref ?? getWorkspaceDocumentRef(doc);
  const reference = ref ? persistWorkspaceRef(ref) : undefined;
  const identity = useWorkspaceViewIdentity();
  useMountEffect(() => {
    if (reference?.origin.kind === 'hosted')
      controller.adoptLegacyWorkspace(doc.id, reference);
    // The descriptor and content checkpoints are independent. A missing native
    // browser (unsupported host or interrupted save) cannot stand in for a canvas.
    const stale = controller
      .getSnapshot()
      .tabs.filter(
        (tab) =>
          tab.resource.kind === 'browser' &&
          !editor?.panes.some(
            (pane) =>
              pane.id === 'main' &&
              pane.tabs.some(
                (content) =>
                  content.adapter.descriptor.viewId ===
                  (tab.resource.kind === 'browser'
                    ? tab.resource.contentViewId
                    : null),
              ),
          ),
      );
    // A split left empty by an earlier session, and not on screen, is no place.
    const restored = controller.getSnapshot();
    const emptySplits = restored.tabs.filter(
      (tab) =>
        tab.resource.kind === 'split' &&
        !isPanelSpace(tab.resource) &&
        tab.id !== restored.activeTabId &&
        !editor
          ?.getPaneForAnchor(editorTabAnchor(tab))
          ?.tabs.some(
            (content) => content.adapter.descriptor.resource.kind !== 'tools',
          ),
    );
    stale.push(...emptySplits);
    if (stale.length) controller.close(stale.map((tab) => tab.id));
    // Pages and legacy splits follow the foreground document. Managed Spaces
    // are owned by their original workspace and stay available on its strip.
    const context = controller.getSnapshot();
    if (
      (context.contextWorkspaceKey ?? context.contextWorkspaceId) !==
      identity.key
    ) {
      const foreign = context.tabs.filter((tab) => {
        const main = mainViewResource(tab);
        return (
          !isPanelSpace(tab.resource) &&
          main.kind === 'canvas' &&
          editorTabWorkspaceKey(main) !== identity.key
        );
      });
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
    const target = activeTab ? mainViewResource(activeTab) : undefined;
    // The tab strip opens the file where Main does (`mainOpeningPageId`).
    const firstPage = doc.getUserPages()[0];
    if (
      target?.kind === 'canvas' &&
      editorTabWorkspaceKey(target) === identity.key &&
      userPage(target.pageId)
    ) {
      const opening = mainOpeningPageId({
        key: identity.key,
        tabs: initial,
        firstPageId: firstPage?.id,
        hasPage: (id) => userPage(id) !== undefined,
      });
      if (opening) ports.page.getState().setActivePageId(opening);
      if (firstPage && opening === firstPage.id && target.pageId !== opening)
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
      (target?.kind === 'canvas' &&
        !userPage(target.pageId) &&
        !isPanelSpace(activeTab?.resource))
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
    const rememberPage = (page: { id: string; name: string }) =>
      controller.rememberView(identity.key, {
        kind: 'canvas',
        workspaceId: doc.id,
        pageId: page.id,
        reference,
        title: page.name,
      });
    const snapshot = controller.getSnapshot();
    const selected = snapshot.tabs.find(
      (tab) => tab.id === snapshot.activeTabId,
    );
    if (selected?.resource.kind === 'canvas') {
      const page = userPage(selected.resource.pageId);
      if (page) rememberPage(page);
    }
    const releasePages = doc.subscribePages(update);
    const releaseActive = ports.page.subscribe((next, previous) => {
      if (!next.activePageId || next.activePageId === previous.activePageId)
        return;
      const page = userPage(next.activePageId);
      // A split showing this page in Main stays the place on screen.
      const snapshot = controller.getSnapshot();
      const current = snapshot.tabs.find(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const main = current ? mainViewResource(current) : null;
      if (isPanelSpace(current?.resource)) return;
      if (
        current?.resource.kind === 'split' &&
        main?.kind === 'canvas' &&
        editorTabWorkspaceKey(main) === identity.key &&
        main.pageId === next.activePageId
      )
        return;
      if (page) {
        rememberPage(page);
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
