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
  useLayoutEffect,
  useState,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { QueryClientContext, QueryObserver } from '@tanstack/react-query';
import type { CodeProject } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { codeProjectOptions } from '../queries/codeProjectQueries';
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
const AvailableContext = createContext(false);
const ProjectContext = createContext<ReturnType<
  typeof createCodeModeProject
> | null>(null);
export function useCodeModeProject() {
  return use(ProjectContext);
}
const noSubscribe = () => () => {};
const design = () => 'design' as const;
const app = () => 'app' as const;
const noBounds = () => null;

export function CodeModeProvider({
  children,
  enabled = import.meta.env.DEV,
}: {
  children: ReactNode;
  enabled?: boolean;
}) {
  const session = useCanvasSession();
  const editor = useEditorSpace();
  const tabs = useOptionalEditorTabsOwner();
  const binding = useOptionalWorkspaceDocumentBinding();
  const identity = workspaceViewIdentity(
    session.document.id,
    binding?.ref ?? getWorkspaceDocumentRef(session.document),
  );
  const available = useRef(enabled);
  const canEnterCode = () => {
    if (!available.current) return false;
    const current = tabs?.controller.getSnapshot();
    const key = current?.contextWorkspaceKey ?? current?.contextWorkspaceId;
    if (key && key !== identity.key && key !== identity.legacyKey) return false;
    const active = current?.tabs.find(({ id }) => id === current.activeTabId);
    return !isPanelSpace(active?.resource);
  };
  const [{ owner, storage, initialCamera }] = useState(() => {
    const storage =
      tabs && createCodePresentationStorage(tabs.ownerId, identity.key);
    const saved = storage?.read();
    return {
      owner: createCodeModePresentation(
        animateCodeModeSwap,
        canEnterCode,
        saved,
      ),
      storage,
      initialCamera: saved?.camera,
    };
  });
  const camera = useRef(initialCamera);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const flush = () => {
    if (saveTimer.current === undefined) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    storage?.write(owner.capture(), camera.current);
  };
  const scheduleSave = () => {
    if (!storage) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 150);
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
  useLayoutEffect(() => {
    available.current = enabled;
    owner.refreshMode();
  }, [enabled, owner]);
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
    <AvailableContext value={enabled}>
      <Context value={owner}>
        <ProjectContext value={project}>
          {enabled && tabs && editor ? (
            <ProjectPreviewConnection project={project} />
          ) : null}
          {children}
        </ProjectContext>
      </Context>
    </AvailableContext>
  );
}
export function useCodeModeAvailable() {
  return use(AvailableContext);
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

/** Canonical preview content presented without entering the saved tab/pane graph. */
function ProjectPreviewConnection({
  project,
}: {
  project: ReturnType<typeof createCodeModeProject>;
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
    const unbind = project.bindPreview(lifecycle.open, lifecycle.close);
    const workspaceId = session.document.id;
    const host = getClientHost().localAi;
    const catalogue =
      queryClient && host?.codeProject
        ? new QueryObserver(
            queryClient,
            codeProjectOptions(tabs.ownerId, workspaceId, host),
          )
        : null;
    let projects: readonly Pick<CodeProject, 'id' | 'name' | 'connected'>[] =
      [];
    const unbindOpener = editor.bindCodeProjectPreview(
      project.openExisting,
      ({ id }) => {
        const entry = projects.find((item) => item.id === id);
        return !entry || entry.connected === true;
      },
    );
    let mode = owner.getMode();
    let legacyPreviewAnchor = editor.getMainAnchor();
    const resumeConnected = () => {
      if (owner.getMode() !== 'code' || project.getSnapshot().phase !== 'idle')
        return;
      // Legacy splits can lend the browser from the page where Code was opened.
      // Browsers revealed by Design navigation belong to their own views.
      const canResumeLegacyBrowser =
        legacyPreviewAnchor === editor.getMainAnchor() &&
        !isPanelSpace(activeTab()?.resource) &&
        !projects.some((item) => item.connected);
      const browser = canResumeLegacyBrowser
        ? editor.getVisiblePaneContents().find((content) => {
            const view = content.adapter.browser;
            return (
              view?.codeProject &&
              view.workspaceId === workspaceId &&
              (!catalogue ||
                projects.some((item) => item.id === view.codeProject?.id))
            );
          })?.adapter.browser
        : undefined;
      if (browser?.codeProject)
        void project.openExisting({ ...browser.codeProject, workspaceId });
      else void project.resumeExisting();
    };
    if (mode === 'code') lifecycle.prepare();
    const readCatalogue = () => {
      const items = catalogue?.getCurrentResult().data;
      if (!items) return;
      const previous = projects;
      projects = items.filter((item) => item.workspaceId === workspaceId);
      for (const item of previous) {
        if (projects.some((next) => next.id === item.id)) continue;
        const reference = { id: item.id, name: item.name, workspaceId };
        editor.closeCodeProjectBrowser(reference);
        if (!item.connected) void project.discardProject(reference);
      }
      const connected = projects.find((item) => item.connected);
      const main = connected
        ? { id: connected.id, name: connected.name, workspaceId }
        : null;
      if (main) editor.closeCodeProjectBrowser(main);
      void project.syncConnected(main);
      if (!connected) resumeConnected();
    };
    const stopCatalogue = catalogue?.subscribe(readCatalogue);
    readCatalogue();
    resumeConnected();
    const stopConnected = editor.space.subscribe(resumeConnected);
    const unsubscribe = owner.subscribe(() => {
      const next = owner.getMode();
      if (next === mode) return;
      mode = next;
      if (next === 'code') {
        legacyPreviewAnchor = editor.getMainAnchor();
        lifecycle.prepare();
        resumeConnected();
      } else lifecycle.hide();
    });
    return () => {
      unsubscribe();
      stopConnected();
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
