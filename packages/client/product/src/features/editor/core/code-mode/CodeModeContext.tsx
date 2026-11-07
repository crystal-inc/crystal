import { isPanelSpace } from '../editor-tabs/editorTabs';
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
import type { CodeProject } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { codeProjectOptions } from '../queries/codeProjectQueries';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { connectCodeModeCanvas } from './codeModeCanvas';
import { codeModeCanvasTransform } from './codeModeGeometry';
import {
  createCodeModePresentation,
  type CodeModePresentation,
} from './codeModePresentation';

const Context = createContext<CodeModePresentation | null>(null);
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

export function CodeModeProvider({ children }: { children: ReactNode }) {
  const [owner] = useState(() =>
    createCodeModePresentation(animateCodeModeSwap),
  );
  const session = useCanvasSession();
  const editor = useEditorSpace();
  const tabs = useOptionalEditorTabsOwner();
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
    let mode = owner.getMode();
    const unsubscribe = owner.subscribe(() => {
      const next = owner.getMode();
      if (next === mode) return;
      mode = next;
      if (next === 'design') void project.leave();
    });
    return () => {
      unsubscribe();
      queueMicrotask(() => {
        if (generation.current === current) {
          owner.finishTransition();
          project.dispose();
        }
      });
    };
  });
  useMountEffect(() =>
    editor
      ? connectCodeModeCanvas(
          owner,
          session.binding.state,
          editor.space,
          session.binding.isCurrent,
        )
      : undefined,
  );
  return (
    <Context value={owner}>
      <ProjectContext value={project}>
        {tabs && editor ? <ProjectPreviewConnection project={project} /> : null}
        {children}
      </ProjectContext>
    </Context>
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
        editor.present(content, owner.isAppVisible, isSpaceVisible),
      start: (reference) => tabs.previews.entry(reference).open(),
    });
  });
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const unbind = project.bindPreview(lifecycle.open, lifecycle.close);
    const unbindOpener = editor.bindCodeProjectPreview(project.openExisting);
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
        if (!item.connected && !projects.some((next) => next.id === item.id))
          void project.discardProject({
            id: item.id,
            name: item.name,
            workspaceId,
          });
      }
      const connected = projects.find((item) => item.connected);
      void project.syncConnected(
        connected
          ? { id: connected.id, name: connected.name, workspaceId }
          : null,
      );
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
