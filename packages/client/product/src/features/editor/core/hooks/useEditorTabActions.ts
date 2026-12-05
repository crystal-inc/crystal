import { useNavigateCodePage } from '../code-mode/useCodeModeDockActions';
import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { useNavigation } from '@/navigation/RouterProvider';
import { useEditorTabsOwner } from './useEditorTabs';
import {
  useEditorSpace,
  type EditorPane,
} from '../workspace/EditorSpaceContext';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions } from './usePage';
import { useEditorNavigationIntent } from './useEditorNavigationIntent';
import {
  editorTabAnchor,
  editorTabWorkspaceKey,
  isPanelSpace,
  mainViewResource,
  oppositeSide,
  tabsClosedBy,
  type EditorTab,
  type EditorViewResource,
  type SplitSide,
} from '../editor-tabs/editorTabs';
import type { CanvasResourceDescriptor } from '../editor-space/editorSpace';
import type { RecentEditorView } from '../editor-tabs/recentEditorViews';
import { getClientHost } from '@/platform';
import {
  codeProjectPreviewFromStatus,
  sameCodeProjectPreview,
} from '../code-projects/codeProjectPreviews';
import { normalizeBrowserUrl } from '@/platform/BrowserHost';
import { browserMatchesAddress } from '../browser/browserContent';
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
import {
  FIRST_PANEL_SPACE_PANE,
  SECOND_PANEL_SPACE_PANE,
  isPanelSpacePane,
  type PanelSpacePaneId,
} from '../editor-space/panelSpacePanes';
import {
  findSpaceCanvasTab,
  type SpaceTabDrop,
} from '../editor-space/panelSpaceDock';
import {
  handoffWorkspaceDocument,
  type RetainWorkspaceDocument,
} from '../workspace/workspaceDocumentHandoff';

/** Where a new page goes when it is made for Main's half of a split. */
export interface SplitHalfTarget {
  readonly split: EditorTab;
}
interface SpacePaneTarget {
  readonly paneId: PanelSpacePaneId;
  readonly anchor: string | null;
  readonly viewId?: string;
}
interface SpaceTabTarget extends SpacePaneTarget {
  readonly viewId: string;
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
  const ports = useCanvasPorts();
  const navigation = useNavigation();
  const pages = usePageActions();
  const captureNavigation = useEditorNavigationIntent();
  const navigateCodePage = useNavigateCodePage();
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
    !isPanelSpace(tab.resource) &&
    !editor
      ?.getPaneForAnchor(editorTabAnchor(tab))
      ?.tabs.some(
        (content) => content.adapter.descriptor.resource.kind !== 'tools',
      );
  const activate = (tab: EditorTab) => {
    if (
      tab.resource.kind === 'canvas' &&
      editorTabWorkspaceKey(tab.resource) === identity.key &&
      navigateCodePage(tab.resource.pageId)
    )
      return;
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
        if (!isPanelSpace(tab.resource) && doc.getPage(main.pageId)) {
          controller.rememberView(identity.key, { ...main, title: tab.title });
          ports.page.getState().setActivePageId(main.pageId);
        }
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
  const close = (ids: readonly string[], preferredTabId?: string) => {
    const snapshot = controller.getSnapshot();
    const activeClosing = ids.includes(snapshot.activeTabId ?? '');
    const leaving = tabsClosedBy(snapshot.tabs, ids);
    const next = controller.close(ids, preferredTabId);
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
  const lastCanvasPage = () => {
    const previousPageId =
      controller.getSnapshot().lastPageByWorkspace?.[identity.key];
    return (
      (previousPageId ? doc.getPage(previousPageId) : undefined) ??
      doc.getUserPages()[0]
    );
  };
  const closeSpaceTab = (viewId?: string) => {
    const emptySpaceId = editor?.closeSpacePaneTab(viewId);
    if (!emptySpaceId) return;
    const snapshot = controller.getSnapshot();
    const page = lastCanvasPage();
    const preferred =
      page &&
      snapshot.tabs.find(
        ({ resource }) =>
          resource.kind === 'canvas' &&
          editorTabWorkspaceKey(resource) === identity.key &&
          resource.pageId === page.id,
      );
    close([emptySpaceId], preferred?.id);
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
  const openSpace = () => editor?.openEmptySpace() ?? false;
  const focusSpacePage = (
    pane: EditorPane | undefined,
    resource: EditorViewResource,
  ) => {
    const viewId = findSpaceCanvasTab(pane?.tabs ?? [], resource)?.adapter
      .descriptor.viewId;
    if (viewId) editor?.select(viewId);
    return viewId;
  };
  const openSpacePage = (
    { paneId, anchor, viewId }: SpacePaneTarget,
    workspaceId: string,
    pageId: string,
    title: string,
    suppliedReference?: StoredWorkspaceRef,
    retainWorkspace?: RetainWorkspaceDocument,
    drop?: SpaceTabDrop,
  ) => {
    if (!editor || editor.getAnchor() !== anchor) return;
    const pane = editor
      .getPanes()
      .find((pane) => pane.anchor === anchor && pane.id === paneId);
    if (!pane && drop?.kind !== 'split') return;
    if (viewId && pane?.activeViewId !== viewId) return;
    const reference = referenceFor(workspaceId, suppliedReference);
    const existing = focusSpacePage(pane, {
      kind: 'canvas',
      workspaceId,
      pageId,
      reference,
    });
    if (existing) return existing;
    const content = owner.createCanvas(
      workspaceId,
      pageId,
      title,
      reference,
      paneId,
    );
    if (content) {
      const release = retainWorkspace?.();
      try {
        return editor.open(
          release ? handoffWorkspaceDocument(content, release) : content,
          { drop, replace: viewId ? { anchor, viewId } : undefined },
        );
      } catch (error) {
        release?.();
        throw error;
      }
    }
  };
  const createPage = async (
    target: 'main' | 'side' | SplitHalfTarget | SpaceTabTarget = 'main',
    name?: string,
  ) => {
    const stillCurrent = captureNavigation();
    const pageId = await runWorkspaceAction(doc, 'Add page', () =>
      doc.addPage(name ?? nextPageName(doc.getUserPages())),
    );
    if (!stillCurrent()) return;
    const page = doc.getPage(pageId);
    if (!page) return;
    if (typeof target === 'object' && 'paneId' in target) {
      openSpacePage(target, doc.id, page.id, page.name);
      return;
    }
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
    if (target === 'main') {
      if (!navigateCodePage(page.id))
        activate(controller.open(resource, page.name));
    } else {
      const updated = controller.updateSplit(target.split.id, {
        primary: resource,
        title: page.name,
      });
      if (updated) activate(updated);
    }
  };
  const openBrowser = (
    target: 'main' | 'side' | PanelSpacePaneId | SpaceTabTarget = 'main',
    url: string | null = null,
    drop?: SpaceTabDrop,
    focusFallback?: () => boolean,
  ) => {
    if (!getClientHost().browser || !editor) return false;
    if (
      target === 'main' &&
      (editor.focusBrowserSpace(
        (adapter) => browserMatchesAddress(adapter, url),
        { single: url === null },
      ) ||
        focusFallback?.())
    )
      return true;
    const replace = typeof target === 'object' ? target : undefined;
    const paneId =
      typeof target === 'object'
        ? target.paneId
        : target === 'main'
          ? FIRST_PANEL_SPACE_PANE
          : target;
    const content = owner.createBrowser(paneId, url, doc.id);
    if (!content) return false;
    if (target === 'main') {
      if (editor.openBrowserSpace(content)) return true;
      content.close();
      return false;
    }
    return !!editor.open(content, { drop, replace });
  };
  const openBrowserPreview = (url: string) => {
    const address = normalizeBrowserUrl(url);
    const focusProject = () => {
      if (!editor) return false;
      // Older cards only stored a URL. Reuse a project only when it is an unambiguous live match.
      const matches = editor
        .getContents(identity.key)
        .filter(
          ({ adapter: { browser, signal } }) =>
            !signal.aborted &&
            browser?.workspaceId === doc.id &&
            browser.codeProject &&
            browser.getSnapshot().url === address,
        );
      const view = matches.length === 1 ? matches[0] : undefined;
      if (!view) return false;
      const { viewId } = view.adapter.descriptor;
      return editor.isCodePresentationActive()
        ? editor.selectCodeBrowser(viewId)
        : editor.revealSpaceView(viewId);
    };
    return editor?.isCodePresentationActive()
      ? editor.openCodeBrowserAddress(address, focusProject)
      : openBrowser('main', address, undefined, focusProject);
  };
  const openCodeProject = async (
    selected: { id: string; workspaceId: string },
    target?: SpaceTabTarget,
    assertAdmission?: () => void,
  ) => {
    const { browser, localAi } = getClientHost();
    if (!browser || !localAi?.codeProject || !editor) return false;
    const isCurrent = controller.captureIntent();
    const codeActivation = editor.getCodeActivationRevision();
    assertAdmission?.();
    const result = await localAi
      .codeProject(
        selected.workspaceId,
        {
          action: 'preview_status',
          projectId: selected.id,
          includeRecipe: true,
        },
        crypto.randomUUID(),
      )
      .catch(() => undefined);
    assertAdmission?.();
    if (
      !result ||
      !('project' in result) ||
      !isCurrent() ||
      editor.getCodeActivationRevision() !== codeActivation
    )
      return false;
    const resolved = result.project;
    const runtime = resolved.runtime;
    const ready =
      runtime?.phase === 'ready' && !!runtime.url && !!runtime.attemptId;
    if (
      resolved.id !== selected.id ||
      resolved.workspaceId !== selected.workspaceId ||
      resolved.status !== 'ready' ||
      (!ready && !resolved.preview)
    )
      return false;
    const project = codeProjectPreviewFromStatus(result, selected.workspaceId);
    if (!target && editor.isCodePresentationActive())
      return editor.openCodeProjectPreview(
        project,
        resolved.connected === true,
        true,
        undefined,
        assertAdmission
          ? async () => {
              assertAdmission();
              return true;
            }
          : undefined,
      );
    const existing =
      !target &&
      editor.focusBrowserSpace(
        ({ browser }) =>
          browser?.workspaceId === project.workspaceId &&
          sameCodeProjectPreview(browser.codeProject, project),
      );
    if (!existing) {
      const content = owner.createBrowser(
        target?.paneId ?? FIRST_PANEL_SPACE_PANE,
        null,
        project.workspaceId,
        project,
      );
      if (!content) return false;
      if (target) {
        if (!editor.open(content, { replace: target })) return false;
      } else if (!editor.openBrowserSpace(content)) {
        content.close();
        return false;
      }
    }
    return true;
  };
  const openRecentView = (target: SpaceTabTarget, view: RecentEditorView) => {
    if (view.kind === 'canvas')
      return openSpacePage(
        target,
        view.workspaceId,
        view.pageId,
        view.title,
        view.reference,
      );
    if (view.kind === 'web') return openBrowser(target, view.url);
    return openCodeProject(
      { id: view.projectId, workspaceId: view.workspaceId },
      target,
    );
  };
  const openSplitFromTab = (dragged: EditorTab, side: SplitSide) => {
    const resource = dragged.resource;
    if (resource.kind === 'split' || !editor) return;
    if (resource.kind === 'canvas') {
      editor.openCanvasBeside(resource, dragged.title, side);
      return;
    }
    const source = editor
      .getPanes()
      .flatMap((pane) => pane.tabs)
      .find((tab) => tab.adapter.descriptor.viewId === resource.contentViewId)
      ?.adapter.browser;
    if (!source || !getClientHost().browser) return;
    if (
      editor.openViewBeside({
        side,
        create: (paneId) =>
          owner.createBrowser(
            paneId,
            browserUrl(resource.contentViewId),
            source.workspaceId ?? doc.id,
            source.codeProject,
          ),
      })
    )
      close([dragged.id]);
  };
  return {
    activate,
    openSpace,
    openSpacePage,
    openRecentView,
    openPage: (
      workspaceId: string,
      pageId: string,
      title: string,
      workspaceName?: string,
      suppliedReference?: StoredWorkspaceRef,
    ) => {
      const reference = referenceFor(workspaceId, suppliedReference);
      const resource = {
        kind: 'canvas' as const,
        workspaceId,
        pageId,
        reference,
      };
      if (
        editorTabWorkspaceKey(resource) === identity.key &&
        navigateCodePage(pageId)
      )
        return;
      activate(controller.open(resource, title, workspaceName));
    },
    openLastCanvasPage() {
      const page = lastCanvasPage();
      if (!page) return false;
      activate(
        controller.open(
          {
            kind: 'canvas',
            workspaceId: doc.id,
            pageId: page.id,
            reference: referenceFor(doc.id),
          },
          page.name,
        ),
      );
      return true;
    },
    createPage,
    openBrowser,
    openBrowserPreview,
    openCodeProject,
    close,
    closeSpaceTab,
    placeBeside,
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
    dockTab: (dragged: EditorTab, target: SpaceTabDrop) => {
      const resource = dragged.resource;
      if (!editor || resource.kind === 'split') return;
      const snapshot = controller.getSnapshot();
      const active = snapshot.tabs.find(
        (tab) => tab.id === snapshot.activeTabId,
      );
      if (!active) {
        activate(dragged);
        return;
      }
      if (!isPanelSpace(active.resource)) {
        if (target.kind !== 'split' || target.placement === 'below') return;
        const sourceAnchor = editor.getAnchor();
        openSplitFromTab(dragged, target.placement);
        const anchor = editor.getAnchor();
        if (anchor === sourceAnchor) return;
        const paneId =
          target.placement === 'left'
            ? FIRST_PANEL_SPACE_PANE
            : SECOND_PANEL_SPACE_PANE;
        return (
          editor
            .getPanes()
            .find((pane) => pane.anchor === anchor && pane.id === paneId)
            ?.activeViewId ?? undefined
        );
      }
      const anchor = editorTabAnchor(active);
      const panes = editor
        .getPanes()
        .filter((pane) => pane.anchor === anchor && isPanelSpacePane(pane.id));
      const placement = target.kind === 'split' ? target.placement : undefined;
      const paneId =
        target.kind === 'split'
          ? editor.spaceSplitPane(target.placement)
          : target.paneId;
      const destination = panes.find((pane) => pane.id === paneId);
      if (!paneId || (!placement && !destination)) return;
      if (resource.kind === 'canvas') {
        const inDestination = focusSpacePage(destination, resource);
        if (inDestination) return inDestination;
        return openSpacePage(
          { paneId, anchor },
          resource.workspaceId,
          resource.pageId,
          dragged.title,
          resource.reference,
          undefined,
          target,
        );
      } else if (
        !openBrowser(paneId, browserUrl(resource.contentViewId), target)
      ) {
        return;
      }
      return (
        editor
          .getPanes()
          .find((pane) => pane.anchor === anchor && pane.id === paneId)
          ?.activeViewId ?? undefined
      );
    },
    rename: pages.renamePage,
    renameSpace: (id: string, title: string) => {
      const tab = controller.getSnapshot().tabs.find((tab) => tab.id === id);
      if (isPanelSpace(tab?.resource) && title.trim())
        controller.updateSplit(id, { title: title.trim() });
    },
    duplicate: pages.duplicatePage,
  };
}
