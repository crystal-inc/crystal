import { useWorkspaceSurface } from '../workspace/useWorkspaceSurface';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { useNavigation } from '@/navigation/RouterProvider';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions } from './usePage';
import { editorTabAnchor, type EditorTab } from '../editor-tabs/editorTabs';
import { getClientHost } from '@/platform';

export function useEditorTabActions() {
  const owner = useEditorTabsOwner();
  const { controller } = owner;
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const ports = useCanvasPorts();
  const navigation = useNavigation();
  const pages = usePageActions();
  const activate = (tab: EditorTab) => {
    controller.activate(tab.id);
    editor?.restore();
    if (
      tab.resource.kind === 'browser' &&
      tab.resource.workspaceId &&
      tab.resource.workspaceId !== doc.id
    )
      navigation.navigate({
        screen: 'editor',
        workspaceId: tab.resource.workspaceId,
      });
    if (tab.resource.kind === 'canvas') {
      if (tab.resource.workspaceId === doc.id) {
        if (doc.getPage(tab.resource.pageId))
          ports.page.getState().setActivePageId(tab.resource.pageId);
      } else
        navigation.navigate({
          screen: 'editor',
          workspaceId: tab.resource.workspaceId,
        });
    }
    editor?.mainFocus();
  };
  return {
    activate,
    openPage: (
      workspaceId: string,
      pageId: string,
      title: string,
      workspaceName?: string,
      target: 'main' | 'side' = 'main',
    ) => {
      if (target === 'side') {
        const content = owner.createCanvas(workspaceId, pageId, title);
        if (content) editor?.open(content);
        return;
      }
      activate(
        controller.open(
          { kind: 'canvas', workspaceId, pageId },
          title,
          workspaceName,
        ),
      );
    },
    createPage: async (target: 'main' | 'side' = 'main', name?: string) => {
      const stillCurrent = controller.captureIntent();
      const intent = navigation.captureNavigation();
      const activePageId = ports.page.getState().activePageId;
      const pageId = await runWorkspaceAction(doc, 'Add page', () => {
        const id = doc.addPage(name ?? nextPageName(doc.getPages()));
        const active = activePageId ? doc.getPage(activePageId) : undefined;
        if (active)
          doc.movePagesToGroup([id], active.groupId, { after: active.id });
        return id;
      });
      if (!stillCurrent() || !intent.isCurrent() || surface.signal.aborted)
        return;
      const page = doc.getPage(pageId);
      if (!page) return;
      if (target === 'side') {
        const content = owner.createCanvas(doc.id, page.id, page.name);
        if (content) editor?.open(content);
      } else
        activate(
          controller.open(
            { kind: 'canvas', workspaceId: doc.id, pageId },
            page.name,
          ),
        );
    },
    openBrowser: (
      target: 'main' | 'side' = 'main',
      url: string | null = null,
    ) => {
      if (!getClientHost().browser || !editor) return false;
      const content = owner.createBrowser(target, url, doc.id);
      if (!content) return false;
      if (target === 'main')
        controller.open(
          {
            kind: 'browser',
            contentViewId: content.adapter.descriptor.viewId,
            workspaceId: doc.id,
          },
          'Browser',
        );
      editor.open(content);
      if (target === 'main') editor.mainFocus();
      return true;
    },
    openCodeProject: (
      project: { id: string; name: string; workspaceId: string },
      target: 'main' | 'side' = 'main',
    ) => {
      if (!getClientHost().browser || !editor) return false;
      const paneId = project.workspaceId === doc.id ? target : 'main';
      const existing = editor
        .getPanes()
        .flatMap((pane) =>
          pane.id === paneId &&
          (paneId === 'main' || pane.anchor === editor.getAnchor())
            ? pane.tabs
            : [],
        )
        .find(
          (content) =>
            content.adapter.browser?.workspaceId === project.workspaceId &&
            content.adapter.browser.codeProject?.id === project.id,
        );
      if (existing) {
        if (paneId === 'main') {
          const tab = controller
            .getSnapshot()
            .tabs.find(
              (tab) =>
                tab.resource.kind === 'browser' &&
                tab.resource.contentViewId ===
                  existing.adapter.descriptor.viewId,
            );
          if (tab) activate(tab);
        } else {
          editor.show(paneId);
          editor.select(existing.adapter.descriptor.viewId);
        }
        owner.previews.entry(project).open();
        return true;
      }
      const content = owner.createBrowser(paneId, null, project.workspaceId, {
        id: project.id,
        name: project.name,
      });
      if (!content) return false;
      if (paneId === 'main')
        controller.open(
          {
            kind: 'browser',
            contentViewId: content.adapter.descriptor.viewId,
            workspaceId: project.workspaceId,
          },
          project.name,
        );
      editor.open(content);
      if (paneId === 'main') editor.mainFocus();
      if (project.workspaceId !== doc.id)
        navigation.navigate({
          screen: 'editor',
          workspaceId: project.workspaceId,
        });
      owner.previews.entry(project).open();
      return true;
    },
    close: (ids: readonly string[]) => {
      const snapshot = controller.getSnapshot();
      const activeClosing = ids.includes(snapshot.activeTabId ?? '');
      const leaving = snapshot.tabs.filter((tab) => ids.includes(tab.id));
      const next = controller.close(ids);
      for (const tab of leaving) editor?.closeOwned(editorTabAnchor(tab));
      if (!next) navigation.navigate({ screen: 'dashboard' });
      else if (activeClosing) activate(next);
    },
    rename: pages.renamePage,
    duplicate: pages.duplicatePage,
  };
}
