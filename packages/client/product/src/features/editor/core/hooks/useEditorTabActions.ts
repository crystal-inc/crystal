import { useWorkspaceSurface } from '../workspace/useWorkspaceSurface';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { useNavigation } from '@/navigation/RouterProvider';
import { useEditorTabsOwner } from './useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions } from './usePage';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  mainViewResource,
  oppositeSide,
  tabsClosedBy,
  type EditorTab,
  type SplitSide,
} from '../editor-tabs/editorTabs';
import type { CanvasResourceDescriptor } from '../editor-space/editorSpace';
import { getClientHost } from '@/platform';
import {
  persistWorkspaceRef,
  type StoredWorkspaceRef,
} from '@/features/workspace-runtime/storedWorkspaceRef';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { useOptionalWorkspaceDocumentService } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import {
  useOptionalWorkspaceCatalog,
  workspaceReferenceForCatalog,
} from '@/features/workspace-catalog';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { workspaceRoute } from '@/navigation/workspaceRoutes';
import { notify } from '@repo/ui-kit/feedback/notify';

/** Where a new page goes when it is made for Main's half of a split. */
export interface SplitHalfTarget {
  readonly split: EditorTab;
}
/** What one half of a split can be switched to. */
export type SplitHalfChoice =
  | { readonly kind: 'tab'; readonly tab: EditorTab }
  | { readonly kind: 'new-page' }
  | { readonly kind: 'new-browser' };

export function useEditorTabActions() {
  const owner = useEditorTabsOwner();
  const { controller } = owner;
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const surface = useWorkspaceSurface();
  const ports = useCanvasPorts();
  const navigation = useNavigation();
  const pages = usePageActions();
  const documents = useOptionalWorkspaceDocumentService();
  const catalog = useOptionalWorkspaceCatalog();
  const identity = useWorkspaceViewIdentity();
  const currentRef =
    useOptionalWorkspaceDocumentBinding()?.ref ?? getWorkspaceDocumentRef(doc);
  const referenceFor = (id: string, supplied?: StoredWorkspaceRef) =>
    supplied ??
    (id === doc.id && currentRef
      ? persistWorkspaceRef(currentRef)
      : documents
        ? persistWorkspaceRef(
            catalog
              ? workspaceReferenceForCatalog(catalog, id, documents)
              : documents.reference(id),
          )
        : undefined);
  /** A split nothing was chosen for: it shows no second view. */
  const isEmptySplit = (tab: EditorTab) =>
    tab.resource.kind === 'split' &&
    !editor
      ?.getPaneForAnchor(editorTabAnchor(tab))
      ?.tabs.some(
        (content) => content.adapter.descriptor.resource.kind !== 'tools',
      );
  const activate = (tab: EditorTab) => {
    // A split activates as the view it shows in Main.
    const main = mainViewResource(tab);
    let destination;
    if (
      (main.kind === 'canvas' || main.reference) &&
      editorTabWorkspaceKey(main) !== identity.key
    ) {
      try {
        if (main.reference) {
          if (!documents) throw new Error('Document service is unavailable');
          destination = workspaceRoute(documents.restore(main.reference));
        } else if (main.kind === 'canvas')
          destination = {
            screen: 'editor' as const,
            workspaceId: main.workspaceId,
          };
      } catch {
        notify('This file is unavailable for the current account.', {
          severity: 'error',
        });
        return;
      }
    }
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
    if (
      main.kind === 'browser' &&
      !main.reference &&
      main.workspaceId &&
      main.workspaceId !== doc.id
    )
      navigation.navigate({
        screen: 'editor',
        workspaceId: main.workspaceId,
      });
    if (main.kind === 'browser' && destination)
      navigation.navigate(destination);
    if (main.kind === 'canvas') {
      if (editorTabWorkspaceKey(main) === identity.key) {
        if (doc.getPage(main.pageId))
          ports.page.getState().setActivePageId(main.pageId);
      } else if (destination) navigation.navigate(destination);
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
    if (!next)
      navigation.navigate({
        screen: 'dashboard',
        ...(currentRef?.origin.kind === 'local'
          ? { libraryId: currentRef.origin.libraryId }
          : {}),
      });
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
        resource.reference,
      );
      if (content) editor?.open(content);
    } else if (resource.kind === 'browser') {
      const url = browserUrl(resource.contentViewId);
      const content = getClientHost().browser
        ? owner.createBrowser('side', url, resource.workspaceId ?? doc.id)
        : null;
      if (!content) return;
      editor?.open(content);
      close([tab.id]);
    }
  };
  /** What a split shows beside Main; nothing while its picker is up. */
  const secondContent = (split: EditorTab) => {
    const pane = editor?.getPaneForAnchor(editorTabAnchor(split));
    const shown = pane?.tabs.filter(
      (content) => content.adapter.descriptor.resource.kind !== 'tools',
    );
    return (
      shown?.find(
        (content) => content.adapter.descriptor.viewId === pane?.activeViewId,
      ) ??
      shown?.[0] ??
      null
    );
  };
  /**
   * Gives a split's second view a tab of its own, so it can fill Main: a page
   * opens its page's tab, a browser reopens its address in a Main browser.
   */
  const ownTabForSecond = (split: EditorTab): EditorTab | null => {
    const content = secondContent(split);
    if (!content) return null;
    const resource = content.adapter.descriptor.resource;
    const title = content.adapter.getMetadata?.().title || content.title;
    if (resource.kind === 'canvas') {
      const canvas = resource as CanvasResourceDescriptor;
      if (!canvas.pageId) return null;
      return controller.open(
        {
          kind: 'canvas',
          workspaceId: canvas.workspaceId,
          pageId: canvas.pageId,
          reference: referenceFor(canvas.workspaceId, canvas.reference),
        },
        title || 'Page',
      );
    }
    const browser = content.adapter.browser;
    if (!browser || !getClientHost().browser) return null;
    const workspaceId = browser.workspaceId ?? doc.id;
    const moved = owner.createBrowser(
      'main',
      browserUrl(content.adapter.descriptor.viewId),
      workspaceId,
      browser.codeProject,
    );
    if (!moved) return null;
    const tab = controller.open(
      {
        kind: 'browser',
        contentViewId: moved.adapter.descriptor.viewId,
        workspaceId,
        reference: referenceFor(workspaceId),
      },
      browser.codeProject?.name ?? 'Browser',
    );
    editor?.open(moved);
    return tab;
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
  const createPage = async (
    target: 'main' | 'side' | SplitHalfTarget = 'main',
    name?: string,
  ) => {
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
      const content = owner.createCanvas(
        doc.id,
        page.id,
        page.name,
        referenceFor(doc.id),
      );
      if (content) editor?.open(content);
      return;
    }
    const resource = {
      kind: 'canvas' as const,
      workspaceId: doc.id,
      pageId,
      reference: referenceFor(doc.id),
    };
    if (target === 'main') activate(controller.open(resource, page.name));
    else {
      const updated = controller.updateSplit(target.split.id, {
        primary: resource,
        title: page.name,
      });
      if (updated) activate(updated);
    }
  };
  const openBrowser = (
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
          reference: referenceFor(doc.id),
        },
        'Browser',
      );
    editor.open(content);
    if (target === 'main') editor.mainFocus();
    return true;
  };
  return {
    activate,
    openPage: (
      workspaceId: string,
      pageId: string,
      title: string,
      workspaceName?: string,
      target: 'main' | 'side' = 'main',
      suppliedReference?: StoredWorkspaceRef,
    ) => {
      const reference = referenceFor(workspaceId, suppliedReference);
      if (target === 'side') {
        const content = owner.createCanvas(
          workspaceId,
          pageId,
          title,
          reference,
        );
        if (content) editor?.open(content);
        return;
      }
      activate(
        controller.open(
          { kind: 'canvas', workspaceId, pageId, reference },
          title,
          workspaceName,
        ),
      );
    },
    createPage,
    openBrowser,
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
            reference: referenceFor(project.workspaceId),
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
    close,
    placeBeside,
    openSplit,
    /** Whether this host can open a browser at all. */
    browserAvailable: !!getClientHost().browser,
    /** Whether a split shows anything beside Main yet. */
    splitHasSecondView: (split: EditorTab) => !!secondContent(split),
    /**
     * Empties one half of a split, so its picker offers what goes there.
     * Replacing Main's view hands Main to the second view, where it already
     * sits, and the half Main leaves is chosen anew.
     */
    replaceSplitView: (split: EditorTab, half: 'main' | 'second') => {
      if (split.resource.kind !== 'split') return;
      const mainSide = split.resource.mainSide;
      if (half === 'main') {
        const own = ownTabForSecond(split);
        if (!own) return;
        controller.updateSplit(split.id, {
          primary: mainViewResource(own),
          mainSide: oppositeSide(mainSide),
          title: own.title,
        });
      }
      editor?.closeOwned(editorTabAnchor(split));
      const updated = controller
        .getSnapshot()
        .tabs.find((tab) => tab.id === split.id);
      if (updated) activate(updated);
    },
    /**
     * Shows `choice` in one half of a split, in place of what is there. Main's
     * half keeps the chosen view's own tab; the other half takes it the way
     * anything is put beside Main (a browser moves).
     */
    showInSplitHalf: (
      split: EditorTab,
      half: 'main' | 'second',
      choice: SplitHalfChoice,
    ) => {
      if (split.resource.kind !== 'split') return;
      if (half === 'second') {
        editor?.closeOwned(editorTabAnchor(split));
        if (choice.kind === 'tab') placeBeside(choice.tab);
        else if (choice.kind === 'new-page') void createPage('side');
        else openBrowser('side');
        return;
      }
      if (choice.kind === 'new-page') {
        void createPage({ split });
        return;
      }
      let tab = choice.kind === 'tab' ? choice.tab : null;
      if (choice.kind === 'new-browser') {
        if (!getClientHost().browser || !editor) return;
        const content = owner.createBrowser('main', null, doc.id);
        if (!content) return;
        tab = controller.open(
          {
            kind: 'browser',
            contentViewId: content.adapter.descriptor.viewId,
            workspaceId: doc.id,
            reference: referenceFor(doc.id),
          },
          'Browser',
        );
        editor.open(content);
      }
      if (!tab || tab.resource.kind === 'split') return;
      const updated = controller.updateSplit(split.id, {
        primary: tab.resource,
        title: tab.title,
      });
      if (updated) activate(updated);
    },
    /** Closes one half of a split; the other fills Main on its own. */
    closeSplitView: (split: EditorTab, half: 'main' | 'second') => {
      if (split.resource.kind !== 'split') return;
      const own = half === 'main' ? ownTabForSecond(split) : null;
      close([split.id]);
      if (own) activate(own);
    },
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
      // A dragged page lands where it is dropped: the page on screen moves to
      // that half and the other half opens empty, to choose.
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
