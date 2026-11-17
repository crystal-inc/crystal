import { CodeSyncProvider } from './CodeSyncContext';
import { editorTabWorkspaceKey, isPanelSpace } from '../editor-tabs/editorTabs';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { getClientHost } from '@/platform';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { animateCodeModeSwap } from './animateCodeModeSwap';
import { createCodeModeProject } from './codeModeProject';
import { createCodeModePreviewLifecycle } from './codeModePreviewLifecycle';
import {
  createContext,
  use,
  useCallback,
  useState,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { QueryClientContext, QueryObserver } from '@tanstack/react-query';
import type { CodeProject, CodeProjectScopeBinding } from '@repo/api-contracts';
import {
  sameCodeProjectPreview,
  type CodeProjectReference,
} from '../code-projects/codeProjectPreviews';
import { useMountEffect } from '@repo/shared/react';
import { codeProjectOptions } from '../queries/codeProjectQueries';
import { useCodeProjectScope } from '../code-projects/useCodeProjectScope';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { useOptionalWorkspaceDocumentBinding } from '../workspace/WorkspaceDocContext';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  createCodePresentationStorage,
  type SavedCodeCamera,
} from '../storage/codePresentationStorage';
import { connectCodeModeCanvas } from './codeModeCanvas';
import { codeModeCanvasTransform } from './codeModeGeometry';
import {
  createCodeModePresentation,
  type CodeModePresentation,
} from './codeModePresentation';

const Context = createContext<CodeModePresentation | null>(null);
const noSubscribe = () => () => {};
const design = () => 'design' as const;
const app = () => 'app' as const;
const noBounds = () => null;

export function CodeModeProvider({ children }: { children: ReactNode }) {
  const session = useCanvasSession();
  const editor = useEditorSpace();
  const tabs = useOptionalEditorTabsOwner();
  const binding = useOptionalWorkspaceDocumentBinding();
  const identity = workspaceViewIdentity(
    session.document.id,
    binding?.ref ?? getWorkspaceDocumentRef(session.document),
  );
  const canEnterCode = () => {
    const current = tabs?.controller.getSnapshot();
    const key = current?.contextWorkspaceKey ?? current?.contextWorkspaceId;
    if (key && key !== identity.key && key !== identity.legacyKey) return false;
    const active = current?.tabs.find(({ id }) => id === current.activeTabId);
    return !isPanelSpace(active?.resource);
  };
  const [{ owner, storage, initialCamera, initialPreview }] = useState(() => {
    const storage =
      tabs && createCodePresentationStorage(tabs.ownerId, identity.key);
    const saved = storage?.read();
    return {
      owner: createCodeModePresentation(
        animateCodeModeSwap,
        canEnterCode,
        saved,
        false,
      ),
      storage,
      initialCamera: saved?.camera,
      initialPreview: saved?.projectPreview,
    };
  });
  const camera = useRef(initialCamera);
  const projectPreview = useRef(initialPreview);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const flush = () => {
    if (saveTimer.current === undefined) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    storage?.write(owner.capture(), camera.current, projectPreview.current);
  };
  const scheduleSave = () => {
    if (!storage) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 150);
  };
  const rememberPreview = (reference: CodeProjectReference | undefined) => {
    projectPreview.current = reference;
    scheduleSave();
  };
  const [project] = useState(() => {
    const host = getClientHost().localAi;
    return createCodeModeProject({
      workspaceId: session.document.id,
      execute: host?.codeProject?.bind(host),
      isCurrent: session.binding.isCurrent,
      isVisible: () => owner.getMode() === 'code',
      assertCanEdit: () => assertWorkspaceCanEdit(session.document),
    });
  });
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const pageStore = session.binding.state.page;
    let mode = owner.getMode();
    let shownCanvasId: string | null = null;
    const unsubscribe = owner.subscribe(() => {
      scheduleSave();
      const next = owner.getMode();
      if (next !== mode) {
        mode = next;
        if (next === 'design') {
          shownCanvasId = null;
          void project.leave();
          return;
        }
        const snapshot = tabs?.controller.getSnapshot();
        const active = snapshot?.tabs.find(
          (tab) => tab.id === snapshot.activeTabId,
        );
        if (
          active?.resource.kind === 'canvas' &&
          !owner.getDockLayout().canvasSourceId
        )
          owner.setCanvasSource(active.id);
      }
      if (next !== 'code' || !tabs || !session.binding.isCurrent()) return;
      const canvas = owner.getScreenView('canvas');
      if (canvas.kind !== 'design' || owner.isOpeningHidden('canvas')) {
        shownCanvasId = null;
        return;
      }
      const id = canvas.id ?? owner.getDockLayout().canvasSourceId;
      if (id === shownCanvasId) return;
      const snapshot = tabs.controller.getSnapshot();
      const tab = snapshot.tabs.find((item) => item.id === id);
      const selected = snapshot.tabs.find(
        (item) => item.id === snapshot.activeTabId,
      );
      if (
        tab?.resource.kind !== 'canvas' ||
        editorTabWorkspaceKey(tab.resource) !== identity.key ||
        (canvas.id === null && selected?.resource.kind === 'split')
      )
        return;
      if (!session.document.getPage(tab.resource.pageId)) return;
      shownCanvasId = id;
      if (snapshot.activeTabId !== id) tabs.controller.activate(tab.id);
      const page = pageStore.getState();
      if (page.activePageId !== tab.resource.pageId)
        page.setActivePageId(tab.resource.pageId);
    });
    let previousTabs = tabs?.controller.getSnapshot().tabs;
    const stopTabChanges = tabs?.controller.subscribe(() => {
      owner.refreshMode();
      const snapshot = tabs.controller.getSnapshot();
      if (previousTabs === snapshot.tabs) return;
      previousTabs = snapshot.tabs;
      if (owner.getMode() !== 'code') return;
      const ids = new Set(
        snapshot.tabs
          .filter(
            (tab) =>
              tab.resource.kind === 'canvas' &&
              editorTabWorkspaceKey(tab.resource) === identity.key,
          )
          .map(({ id }) => id),
      );
      owner.syncCanvasTabs(
        ids,
        snapshot.activeTabId,
        editor?.getCodeBrowserIds() ?? [],
      );
    });
    const stopPageChanges = pageStore.subscribe((next, previous) => {
      if (
        owner.getMode() !== 'code' ||
        !tabs ||
        !session.binding.isCurrent() ||
        !next.activePageId ||
        next.activePageId === previous.activePageId
      )
        return;
      const tab = tabs.controller
        .getSnapshot()
        .tabs.find(
          (tab) =>
            tab.resource.kind === 'canvas' &&
            editorTabWorkspaceKey(tab.resource) === identity.key &&
            tab.resource.pageId === next.activePageId,
        );
      if (tab) owner.followCanvasPage(tab.id);
    });
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      stopPageChanges();
      stopTabChanges?.();
      unsubscribe();
      queueMicrotask(() => {
        if (generation.current === current) {
          owner.finishTransition();
          project.dispose();
        }
      });
    };
  });
  useMountEffect(() => {
    const getPage = () => session.binding.state.page.getState().activePageId;
    const disconnect =
      editor &&
      connectCodeModeCanvas(
        owner,
        session.binding.state,
        editor.space,
        session.binding.isCurrent,
        () => session.binding.state.editing.getState().exitEditing(),
        storage
          ? {
              read() {
                const saved = camera.current;
                return saved?.pageId === getPage() ? saved : undefined;
              },
              write(viewport, size) {
                const pageId = getPage();
                if (!pageId) return;
                camera.current = {
                  pageId,
                  viewport,
                  size,
                } satisfies SavedCodeCamera;
                scheduleSave();
              },
            }
          : undefined,
      );
    owner.refreshMode();
    return disconnect ?? undefined;
  });
  return (
    <Context value={owner}>
      {tabs && editor ? (
        getClientHost().localAi?.bindCodeProjectScope ? (
          <ScopedProjectPreviewConnection
            project={project}
            getPreview={() => projectPreview.current}
            rememberPreview={rememberPreview}
          />
        ) : (
          <ProjectPreviewConnection
            project={project}
            getPreview={() => projectPreview.current}
            rememberPreview={rememberPreview}
          />
        )
      ) : null}
      <CodeSyncModeConnection document={session.document}>
        {children}
      </CodeSyncModeConnection>
    </Context>
  );
}
function CodeSyncModeConnection({
  document,
  children,
}: {
  document: ReturnType<typeof useCanvasSession>['document'];
  children: ReactNode;
}) {
  const active = useEditorMode() === 'code';
  return (
    <CodeSyncProvider document={document} active={active}>
      {children}
    </CodeSyncProvider>
  );
}

export function useCodeModeOwner() {
  return use(Context);
}
export function useEditorMode() {
  const owner = useCodeModeOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getMode ?? design,
  );
}

export function useCodeModeMainScreen() {
  const owner = useCodeModeOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getMainScreen ?? app,
  );
}

const editableWithoutCode = () => true;
export function useCodeModeCanvasEditable() {
  const owner = useCodeModeOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.isCanvasEditable ?? editableWithoutCode,
  );
}

const notTucked = () => false;
export function useCodeModeCanvasVisible() {
  const owner = useCodeModeOwner();
  return !useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.isCanvasTucked ?? notTucked,
  );
}

export function useCodeModeDockLayout() {
  const owner = useCodeModeOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getDockLayout ?? noBounds,
  );
}

export function useCodeModeBounds() {
  const owner = useCodeModeOwner();
  return useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getBounds ?? noBounds,
  );
}

/** Render-time transforms follow snapshots, including when React Compiler memoizes. */
export function useCodeModeCanvasTransform() {
  const owner = useCodeModeOwner();
  const bounds = useCodeModeBounds();
  const opening = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.getCanvasRect ?? noBounds,
  );
  return opening && bounds
    ? codeModeCanvasTransform(opening, bounds.preview)
    : undefined;
}

/** Frame measurements are shared by all parking anchors; there is no idle polling. */
export function useCodeModeFrameRef() {
  const owner = useCodeModeOwner();
  return useCallback(
    (element: HTMLElement | null) => {
      if (!element || !owner) return;
      const publish = () => {
        const { x, y, width, height } = element.getBoundingClientRect();
        owner.setBounds({
          ...owner.getBounds(),
          application: { x, y, width, height },
        });
      };
      const observer = new ResizeObserver(publish);
      observer.observe(element);
      window.addEventListener('resize', publish);
      publish();
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', publish);
      };
    },
    [owner],
  );
}

type ProjectPreviewConnectionProps = {
  project: ReturnType<typeof createCodeModeProject>;
  getPreview(): CodeProjectReference | undefined;
  rememberPreview(reference: CodeProjectReference | undefined): void;
};

function ScopedProjectPreviewConnection(props: ProjectPreviewConnectionProps) {
  const { document } = useCanvasSession();
  const scope = useCodeProjectScope(document.id);
  return scope.ready ? (
    <ProjectPreviewConnection
      key={scope.scopeKey}
      scopeKey={scope.scopeKey}
      binding={scope.binding}
      {...props}
    />
  ) : null;
}

/** Canonical preview content presented without entering the saved tab/pane graph. */
function ProjectPreviewConnection({
  project,
  getPreview,
  rememberPreview,
  scopeKey,
  binding: scopeBinding,
}: ProjectPreviewConnectionProps & {
  scopeKey?: string;
  binding?: CodeProjectScopeBinding;
}) {
  const editor = useEditorSpace()!;
  const tabs = useOptionalEditorTabsOwner()!;
  const owner = useCodeModeOwner()!;
  const session = useCanvasSession();
  const queryClient = use(QueryClientContext);
  const binding = useOptionalWorkspaceDocumentBinding();
  const { key: workspaceKey } = workspaceViewIdentity(
    session.document.id,
    binding?.ref ?? getWorkspaceDocumentRef(session.document),
  );
  const activeTab = () => {
    const { tabs: items, activeTabId } = tabs.controller.getSnapshot();
    return items.find((tab) => tab.id === activeTabId);
  };
  const [lifecycle] = useState(() => {
    const isSpaceVisible = () => !owner.isCanvasTucked();
    return createCodeModePreviewLifecycle({
      // A Space keeps every pane in place, including its browser tabs.
      getVisibleContents: () =>
        isPanelSpace(activeTab()?.resource)
          ? []
          : editor.getVisiblePaneContents(),
      create: (reference) =>
        tabs.createBrowser(
          'presentation',
          null,
          reference.workspaceId,
          reference,
        ),
      present: (content) =>
        editor.present(
          content,
          owner.isProjectVisible,
          isSpaceVisible,
          owner,
          workspaceKey,
        ),
      start: (reference) => tabs.previews.entry(reference).open(),
    });
  });
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const unbind = project.bindPreview(
      (reference, ephemeral) => {
        if (!lifecycle.open(reference, ephemeral, true)) return false;
        if (!ephemeral) rememberPreview(reference);
        return true;
      },
      (reference) => {
        if (sameCodeProjectPreview(getPreview(), reference))
          rememberPreview(undefined);
        return lifecycle.close(reference);
      },
    );
    const workspaceId = session.document.id;
    const host = getClientHost().localAi;
    const catalogue =
      queryClient && host?.codeProject
        ? new QueryObserver(
            queryClient,
            codeProjectOptions(tabs.ownerId, workspaceId, host, {
              mode: 'workspace',
              scopeKey,
              binding: scopeBinding,
              ready: true,
            }),
          )
        : null;
    let projects: readonly Pick<CodeProject, 'id' | 'name' | 'connected'>[] =
      [];
    const closeMainPreview = () => {
      const reference = getPreview();
      if (!reference) return;
      rememberPreview(undefined);
      void project.discardProject(reference);
    };
    const unbindOpener = editor.bindCodeProjectPreview(
      (reference, _alreadyStarted, signal, confirm) =>
        project.openExisting(reference, true, signal, confirm),
      ({ id }) => projects.find((item) => item.id === id)?.connected === true,
      closeMainPreview,
      workspaceKey,
    );
    const restore = () => {
      const reference = getPreview();
      if (!reference || !project.restoreExisting(reference))
        lifecycle.prepare();
    };
    let mode = owner.getMode();
    if (mode === 'code') restore();
    const readCatalogue = () => {
      const result = catalogue?.getCurrentResult();
      if (!result?.isSuccess || result.isFetching) return;
      const items = result.data;
      const previous = projects;
      projects = items.filter((item) => item.workspaceId === workspaceId);
      const reference = getPreview();
      if (reference && !projects.some((item) => item.id === reference.id))
        closeMainPreview();
      for (const item of previous) {
        if (projects.some((next) => next.id === item.id)) continue;
        editor.closeCodeProjectBrowser({
          id: item.id,
          name: item.name,
          workspaceId,
        });
      }
    };
    const stopCatalogue = catalogue?.subscribe(readCatalogue);
    readCatalogue();
    const unsubscribe = owner.subscribe(() => {
      const next = owner.getMode();
      if (next === mode) return;
      mode = next;
      if (next === 'code') restore();
      else lifecycle.hide();
    });
    return () => {
      unsubscribe();
      stopCatalogue?.();
      unbind();
      unbindOpener();
      lifecycle.hide();
      queueMicrotask(() => {
        if (generation.current === current) lifecycle.dispose();
      });
    };
  });
  return null;
}
