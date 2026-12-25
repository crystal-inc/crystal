import { runWorkspaceAction } from '../workspace/workspaceActions';
import { nextPageName } from '../operations/pages/nextPageName';
import { useNavigation } from '@/navigation/RouterProvider';
import { useEditorTabsOwner } from './useEditorTabs';
import {
  useWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from '../workspace/WorkspaceDocContext';
import { useCanvasPorts } from './useCanvasState';
import { usePageActions } from './usePage';
import { useEditorNavigationIntent } from './useEditorNavigationIntent';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import {
  editorTabWorkspaceKey,
  type EditorTab,
} from '../editor-tabs/editorTabs';
import { getClientHost } from '@/platform';
import { normalizeBrowserUrl, type BrowserHost } from '@/platform/BrowserHost';
import type { CodeProject } from '@repo/api-contracts';
import {
  openLoopbackPreview,
  openPreviewExternally,
  type ExternalPreviewOutcome,
} from '../code-projects/openPreviewExternally';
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

export function useEditorTabActions() {
  const owner = useEditorTabsOwner();
  const { controller } = owner;
  const editor = useEditorSpace();
  const doc = useWorkspaceDoc();
  const ports = useCanvasPorts();
  const navigation = useNavigation();
  const pages = usePageActions();
  const captureNavigation = useEditorNavigationIntent();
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
  const activate = (tab: EditorTab) => {
    const page = tab.resource;
    let destination;
    if (editorTabWorkspaceKey(page) !== identity.key) {
      try {
        if (page.reference) {
          if (!documents) throw new Error('Document service is unavailable');
          destination = workspaceRoute(documents.restore(page.reference));
        } else
          destination = {
            screen: 'editor' as const,
            workspaceId: page.workspaceId,
          };
      } catch {
        notify('This file is unavailable for the current account.', {
          severity: 'error',
        });
        return;
      }
    }
    controller.activate(tab.id);
    if (destination) navigation.navigate(destination);
    else if (doc.getPage(page.pageId))
      ports.page.getState().setActivePageId(page.pageId);
    editor?.mainFocus();
  };
  const close = (ids: readonly string[], preferredTabId?: string) => {
    const snapshot = controller.getSnapshot();
    const activeClosing = ids.includes(snapshot.activeTabId ?? '');
    const next = controller.close(ids, preferredTabId);
    if (!next)
      navigation.navigate({
        screen: 'dashboard',
        ...(currentRef?.origin.kind === 'local'
          ? { libraryId: currentRef.origin.libraryId }
          : {}),
      });
    else if (activeClosing) activate(next);
  };
  const createPage = async (name?: string) => {
    const stillCurrent = captureNavigation();
    const pageId = await runWorkspaceAction(doc, 'Add page', () =>
      doc.addPage(name ?? nextPageName(doc.getUserPages())),
    );
    if (!stillCurrent()) return;
    const page = doc.getPage(pageId);
    if (!page) return;
    activate(
      controller.open(
        {
          kind: 'canvas',
          workspaceId: doc.id,
          pageId,
          reference: referenceFor(doc.id),
        },
        page.name,
      ),
    );
  };
  /** Where a reader asks to see a preview: a browser tab, or outside the app where there is none. */
  const showPreview = async (browser: BrowserHost, url: string) => {
    if (!editor?.browserTabs.open({ url })) await browser.openExternal(url);
  };
  const openBrowserPreview = async (url: string) => {
    const browser = getClientHost().browser;
    if (!browser) return false;
    const outcome = await openLoopbackPreview(
      normalizeBrowserUrl(url),
      (preview) => showPreview(browser, preview),
    );
    return outcome?.ok ?? false;
  };
  /**
   * Opens a code project's preview once it is ready. `launched` is an attempt
   * the agent already started: that one opens in the system browser, so it
   * never covers the page the reader is on; `signal` withdraws its request. `null` where this host has no browser to open it with.
   */
  const openCodeProject = (
    project: { id: string; name: string; workspaceId: string },
    launched?: CodeProject,
    signal?: AbortSignal,
  ) => {
    const browser = getClientHost().browser;
    if (!browser) return null;
    // A withdrawn request starts nothing.
    if (signal?.aborted)
      return Promise.resolve<ExternalPreviewOutcome>({
        ok: false,
        reason: 'stopped',
      });
    const preview = owner.previews.entry(project);
    const outcome = openPreviewExternally(
      preview,
      (url) =>
        launched ? browser.openExternal(url) : showPreview(browser, url),
      signal,
    );
    if (launched) preview.opened(launched);
    else preview.open();
    return outcome;
  };
  return {
    activate,
    openPage: (
      workspaceId: string,
      pageId: string,
      title: string,
      workspaceName?: string,
      suppliedReference?: StoredWorkspaceRef,
    ) => {
      const reference = referenceFor(workspaceId, suppliedReference);
      activate(
        controller.open(
          { kind: 'canvas', workspaceId, pageId, reference },
          title,
          workspaceName,
        ),
      );
    },
    createPage,
    openBrowserPreview,
    openCodeProject,
    close,
    rename: pages.renamePage,
    duplicate: pages.duplicatePage,
  };
}
