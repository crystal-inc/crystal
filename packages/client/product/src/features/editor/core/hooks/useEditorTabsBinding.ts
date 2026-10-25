import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { decodeCanvasViewSnapshot } from '../workspace/canvasViewSnapshot';
import { useMountEffect } from '@repo/shared/react';
import { useEditorTabsOwner } from './useEditorTabs';
import { useCanvasPorts } from './useCanvasState';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { editorStorage, EDITOR_STORAGE_KEYS } from '../storage/editorStorage';
import { editorTabAnchor, mainViewResource } from '../editor-tabs/editorTabs';

/** Reconcile only the document whose authenticated editor is actually ready. */
export function useEditorTabsBinding() {
  const { controller } = useEditorTabsOwner();
  const ports = useCanvasPorts();
  const doc = useWorkspaceDoc();
  const editor = useEditorSpace();
  useMountEffect(() => {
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
        tab.id !== restored.activeTabId &&
        !editor
          ?.getPaneForAnchor(editorTabAnchor(tab))
          ?.tabs.some(
            (content) => content.adapter.descriptor.resource.kind !== 'tools',
          ),
    );
    stale.push(...emptySplits);
    if (stale.length) controller.close(stale.map((tab) => tab.id));
    // Opening this document from elsewhere — not by switching to it from one
    // of its own tabs — starts on this document alone: another workspace's
    // pages, and splits showing them, come back only through a new space.
    if (controller.getSnapshot().contextWorkspaceId !== doc.id) {
      const foreign = controller.getSnapshot().tabs.filter((tab) => {
        const main = mainViewResource(tab);
        return main.kind === 'canvas' && main.workspaceId !== doc.id;
      });
      if (foreign.length) controller.close(foreign.map((tab) => tab.id));
    }
    const initial = controller.getSnapshot();
    const activeTab = initial.tabs.find(
      (tab) => tab.id === initial.activeTabId,
    );
    const target = activeTab ? mainViewResource(activeTab) : undefined;
    if (
      target?.kind === 'canvas' &&
      target.workspaceId === doc.id &&
      doc.getPage(target.pageId)
    )
      ports.page.getState().setActivePageId(target.pageId);
    if (initial.tabs.length === 0) {
      const legacy = editorStorage.get<Record<string, unknown>>(
        EDITOR_STORAGE_KEYS.openPageTabs,
        {},
      );
      const candidate = legacy[doc.id];
      const ids: unknown[] | null = Array.isArray(candidate) ? candidate : null;
      for (const page of doc.getPages()) {
        if (ids === null || ids.includes(page.id))
          controller.open(
            { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
            page.name,
          );
      }
      const active = doc.getPage(ports.page.getState().activePageId ?? '');
      if (active)
        controller.open(
          { kind: 'canvas', workspaceId: doc.id, pageId: active.id },
          active.name,
        );
    } else if (
      initial.contextWorkspaceId !== doc.id ||
      (target?.kind === 'canvas' && !doc.getPage(target.pageId))
    ) {
      const saved = decodeCanvasViewSnapshot(
        editor?.getMainViewState(doc.id),
        doc.id,
      );
      const page =
        doc.getPage(saved?.pageId ?? '') ??
        doc.getPage(ports.page.getState().activePageId ?? '') ??
        doc.getPages()[0];
      if (page) {
        controller.open(
          { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
          page.name,
        );
        ports.page.getState().setActivePageId(page.id);
      }
    }
    const update = () => {
      controller.updateWorkspace(doc.id, doc.getPages());
      controller.ensurePages(doc.id, doc.getPages());
    };
    update();
    const releasePages = doc.subscribePages(update);
    const releaseActive = ports.page.subscribe((next, previous) => {
      if (!next.activePageId || next.activePageId === previous.activePageId)
        return;
      const page = doc.getPage(next.activePageId);
      // A split showing this page in Main stays the place on screen.
      const snapshot = controller.getSnapshot();
      const current = snapshot.tabs.find(
        (tab) => tab.id === snapshot.activeTabId,
      );
      const main = current ? mainViewResource(current) : null;
      if (
        current?.resource.kind === 'split' &&
        main?.kind === 'canvas' &&
        main.workspaceId === doc.id &&
        main.pageId === next.activePageId
      )
        return;
      if (page)
        controller.open(
          { kind: 'canvas', workspaceId: doc.id, pageId: page.id },
          page.name,
        );
    });
    return () => {
      releasePages();
      releaseActive();
    };
  });
}
