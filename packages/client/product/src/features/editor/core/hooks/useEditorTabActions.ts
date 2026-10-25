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
  type EditorTab,
} from '../editor-tabs/editorTabs';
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
  const activate = (tab: EditorTab) => {
    let destination;
    if (
      (tab.resource.kind === 'canvas' || tab.resource.reference) &&
      editorTabWorkspaceKey(tab.resource) !== identity.key
    ) {
      try {
        if (tab.resource.reference) {
          if (!documents) throw new Error('Document service is unavailable');
          destination = workspaceRoute(
            documents.restore(tab.resource.reference),
          );
        } else if (tab.resource.kind === 'canvas')
          destination = {
            screen: 'editor' as const,
            workspaceId: tab.resource.workspaceId,
          };
      } catch {
        notify('This file is unavailable for the current account.', {
          severity: 'error',
        });
        return;
      }
    }
    controller.activate(tab.id);
    editor?.restore();
    if (
      tab.resource.kind === 'browser' &&
      !tab.resource.reference &&
      tab.resource.workspaceId &&
      tab.resource.workspaceId !== doc.id
    )
      navigation.navigate({
        screen: 'editor',
        workspaceId: tab.resource.workspaceId,
      });
    if (tab.resource.kind === 'browser' && destination)
      navigation.navigate(destination);
    if (tab.resource.kind === 'canvas') {
      if (editorTabWorkspaceKey(tab.resource) === identity.key) {
        if (doc.getPage(tab.resource.pageId))
          ports.page.getState().setActivePageId(tab.resource.pageId);
      } else if (destination) navigation.navigate(destination);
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
        const content = owner.createCanvas(
          doc.id,
          page.id,
          page.name,
          referenceFor(doc.id),
        );
        if (content) editor?.open(content);
      } else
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
            reference: referenceFor(doc.id),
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
    close: (ids: readonly string[]) => {
      const snapshot = controller.getSnapshot();
      const activeClosing = ids.includes(snapshot.activeTabId ?? '');
      const leaving = snapshot.tabs.filter((tab) => ids.includes(tab.id));
      const next = controller.close(ids);
      for (const tab of leaving) editor?.closeOwned(editorTabAnchor(tab));
      if (!next)
        navigation.navigate({
          screen: 'dashboard',
          ...(currentRef?.origin.kind === 'local'
            ? { libraryId: currentRef.origin.libraryId }
            : {}),
        });
      else if (activeClosing) activate(next);
    },
    rename: pages.renamePage,
    duplicate: pages.duplicatePage,
  };
}
