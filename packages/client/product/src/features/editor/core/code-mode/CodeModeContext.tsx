import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';
import { getClientHost } from '@/platform';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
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
import { useMountEffect } from '@repo/shared/react';
import { useCanvasSession } from '../workspace/CanvasSessionContext';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { connectCodeModeCanvas } from './codeModeCanvas';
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

export function CodeModeProvider({ children }: { children: ReactNode }) {
  const [owner] = useState(createCodeModePresentation);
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
      if (next === 'code') void project.ensure();
      else void project.leave();
    });
    if (mode === 'code') void project.ensure();
    return () => {
      unsubscribe();
      queueMicrotask(() => {
        if (generation.current === current) project.dispose();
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
  const [lifecycle] = useState(() =>
    createCodeModePreviewLifecycle({
      getVisibleContents: editor.getVisibleContents,
      create: (reference) =>
        tabs.createBrowser(
          'presentation',
          null,
          reference.workspaceId,
          reference,
        ),
      present: editor.present,
      start: (reference) => tabs.previews.entry(reference).open(),
    }),
  );
  const generation = useRef(0);
  useMountEffect(() => {
    const current = ++generation.current;
    const unbind = project.bindPreview(lifecycle.open, lifecycle.close);
    let mode = owner.getMode();
    if (mode === 'code') lifecycle.prepare();
    const unsubscribe = owner.subscribe(() => {
      const next = owner.getMode();
      if (next === mode) return;
      mode = next;
      if (next === 'code') lifecycle.prepare();
      else lifecycle.hide();
    });
    return () => {
      unsubscribe();
      unbind();
      lifecycle.hide();
      queueMicrotask(() => {
        if (generation.current === current) lifecycle.dispose();
      });
    };
  });
  return null;
}
