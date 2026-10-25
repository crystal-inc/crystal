import { useWorkspaceSurface } from '../workspace/useWorkspaceSurface';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { useNavigation } from '@/navigation/RouterProvider';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions } from './usePage';
import {
  editorTabAnchor,
  mainViewResource,
  oppositeSide,
  tabsClosedBy,
  type EditorTab,
  type SplitSide,
} from '../editor-tabs/editorTabs';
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
  /** A split nothing was chosen for: it shows no second view. */
  const isEmptySplit = (tab: EditorTab) =>
    tab.resource.kind === 'split' &&
    !editor
      ?.getPaneForAnchor(editorTabAnchor(tab))
      ?.tabs.some(
        (content) => content.adapter.descriptor.resource.kind !== 'tools',
      );
  const activate = (tab: EditorTab) => {
    // Leaving a split nothing was chosen for discards it; it was never a place.
    const snapshot = controller.getSnapshot();
    const leaving = snapshot.tabs.find(
      (value) => value.id === snapshot.activeTabId,
    );
    if (leaving && leaving.id !== tab.id && isEmptySplit(leaving)) {
      editor?.closeOwned(editorTabAnchor(leaving));
      controller.close([leaving.id]);
    }
    controller.activate(tab.id);
    editor?.restore();
    const main = mainViewResource(tab);
    if (main.kind === 'canvas') {
      if (main.workspaceId === doc.id) {
        if (doc.getPage(main.pageId))
          ports.page.getState().setActivePageId(main.pageId);
      } else
        navigation.navigate({
          screen: 'editor',
          workspaceId: main.workspaceId,
        });
    }
    editor?.mainFocus();
  };
  /** The address a browser tab is on, to carry it into another pane. */
  const browserUrl = (contentViewId: string) => {
    const saved = editor?.panes
      .flatMap((pane) => pane.tabs)
      .find((content) => content.adapter.descriptor.viewId === contentViewId)
      ?.adapter.captureViewState?.();
    return saved &&
      typeof saved === 'object' &&
      'url' in saved &&
      typeof saved.url === 'string'
      ? saved.url
      : null;
  };
  const close = (ids: readonly string[]) => {
    const snapshot = controller.getSnapshot();
    const activeClosing = ids.includes(snapshot.activeTabId ?? '');
    const leaving = tabsClosedBy(snapshot.tabs, ids);
    const next = controller.close(ids);
    for (const tab of leaving) editor?.closeOwned(editorTabAnchor(tab));
    if (!next) navigation.navigate({ screen: 'dashboard' });
    else if (
      activeClosing ||
      leaving.some((tab) => tab.id === snapshot.activeTabId)
    )
      activate(next);
  };
  /**
   * Puts an open page or browser into the second half of the split on
   * screen. A browser MOVES: its address opens beside Main and its own tab
   * closes, so it is in one place at a time.
   */
  const placeBeside = (tab: EditorTab) => {
    const resource = tab.resource;
    if (resource.kind === 'canvas') {
      const content = owner.createCanvas(
        resource.workspaceId,
        resource.pageId,
        tab.title,
      );
      if (content) editor?.open(content);
    } else if (resource.kind === 'browser') {
      const url = browserUrl(resource.contentViewId);
      const content = getClientHost().browser
        ? owner.createBrowser('side', url)
        : null;
      if (!content) return;
      editor?.open(content);
      close([tab.id]);
    }
  };
  /** Opens a split of `primary` with nothing chosen yet beside it. */
  const openSplit = (primary: EditorTab, mainSide: SplitSide) => {
    const split = controller.openSplit(
      mainViewResource(primary),
      mainSide,
      primary.title,
    );
    activate(split);
    return split;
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
      const content = owner.createBrowser(target, url);
      if (!content) return false;
      if (target === 'main')
        controller.open(
          { kind: 'browser', contentViewId: content.adapter.descriptor.viewId },
          'Browser',
        );
      editor.open(content);
      if (target === 'main') editor.mainFocus();
      return true;
    },
    close,
    placeBeside,
    openSplit,
    /**
     * A tab dropped on one half of the work area. The view on screen becomes
     * one half of a split and the dropped view the other. Dropping the view
     * already on screen moves it to that half and leaves the other half
     * empty, to choose what goes there. Inside a split, dropping on Main's
     * half replaces Main's view, and on the other half the second view.
     */
    dropOnSide: (dragged: EditorTab, side: SplitSide) => {
      if (dragged.resource.kind === 'split') return;
      const snapshot = controller.getSnapshot();
      const active = snapshot.tabs.find(
        (tab) => tab.id === snapshot.activeTabId,
      );
      if (!active) {
        activate(dragged);
        return;
      }
      if (active.resource.kind === 'split') {
        if (side === active.resource.mainSide) {
          const updated = controller.updateSplit(active.id, {
            primary: dragged.resource,
            title: dragged.title,
          });
          if (updated) activate(updated);
        } else placeBeside(dragged);
        return;
      }
      if (dragged.id === active.id) {
        openSplit(active, side);
        return;
      }
      openSplit(active, oppositeSide(side));
      placeBeside(dragged);
    },
    rename: pages.renamePage,
    duplicate: pages.duplicatePage,
  };
}
