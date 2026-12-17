import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { getClientHost } from '@/platform';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useEditorNavigationIntent } from '@/features/editor/core/hooks/useEditorNavigationIntent';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { revealSourcePage } from '../application/sourcePageCamera';
import { readProjectSources } from '../application/projectSources';
import { openInDesign } from '../application/openInDesign';
import {
  assertProjectFolderName,
  rememberBrowserFolder,
  type BrowserProjectFolder,
} from '../application/browserProjectFolder';
import {
  IDLE_LINK,
  useCodeLinkStore,
  type CodeLinkState,
} from './codeLinkStore';

export interface CodeProjectTarget {
  readonly workspaceId: string;
  readonly projectId: string;
  readonly name: string;
}

export function codeLinkAvailable(): boolean {
  return !!getClientHost().localAi?.codeProject;
}

export function liveAnalysisAvailable(): boolean {
  return codeLinkAvailable() && !!getClientHost().browser?.openFrameSession;
}

export function useOpenSourcePage() {
  const doc = useWorkspaceDoc();
  const actions = useEditorTabActions();
  const scopedSession = useOptionalCanvasSession();
  const captureNavigation = useEditorNavigationIntent();
  return useCallback(
    (pageId: string, title: string) => {
      if (getCurrentDoc() !== doc || !doc.getPage(pageId)) return;
      actions.openPage(doc.id, pageId, title);
      const session = scopedSession ?? mainCanvasSession.read()?.session;
      if (session?.document === doc)
        revealSourcePage(session.binding, pageId, captureNavigation());
    },
    [actions, captureNavigation, doc, scopedSession],
  );
}

export function useOpenSourceProject() {
  const doc = useWorkspaceDoc();
  const openPage = useOpenSourcePage();
  const captureNavigation = useEditorNavigationIntent();
  const update = useCodeLinkStore((s) => s.update);
  return useCallback(
    async (
      target: CodeProjectTarget,
      folder?: BrowserProjectFolder,
      confirmRefresh?: (editedPages: readonly string[]) => Promise<boolean>,
    ) => {
      const key = `${target.workspaceId}/${target.projectId}`;
      if (useCodeLinkStore.getState().links[key]?.phase === 'running') return;
      if (getCurrentDoc() !== doc || doc.id !== target.workspaceId) return;
      let leftDocument = false;
      const stopWatching = subscribeCurrentDoc(() => {
        leftDocument ||= getCurrentDoc() !== doc;
      });
      const active = () => !leftDocument && getCurrentDoc() === doc;
      const stillHere = captureNavigation();
      update(key, {
        phase: 'running',
        step: 'Reading project sources',
        error: null,
      });
      const localAi = getClientHost().localAi;
      try {
        if (folder) assertProjectFolderName(folder, target.name);
        const design = await openInDesign({
          doc,
          project: {
            projectId: target.projectId,
            name: target.name,
            origin: folder ? 'folder' : 'attached',
          },
          readSources: folder
            ? folder.readSources
            : () =>
                readProjectSources(target, localAi?.codeProject?.bind(localAi)),
          isCurrent: active,
          confirmRefresh,
          onStep: (step) => update(key, { step }),
        });
        if (!design.pages.length) {
          update(key, { phase: 'linked', step: null });
          return;
        }
        update(key, { phase: 'linked', step: null, design });
        if (!active()) return;
        if (folder) rememberBrowserFolder(doc, target.projectId, folder);
        const count = design.pages.length;
        notify(
          `${count} source screen${count === 1 ? '' : 's'} available.${design.diagnostics.length ? ' See import details in the Code panel.' : ''}`,
          {
            severity: design.diagnostics.length ? 'warning' : 'info',
          },
        );
        const first = design.pages[0];
        if (first && stillHere()) openPage(first.pageId, first.title);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        update(key, { phase: 'failed', step: null, error: message });
        if (active())
          notify(message, { severity: 'error', durationMs: 10_000 });
      } finally {
        stopWatching();
      }
    },
    [openPage, captureNavigation, doc, update],
  );
}

export function useCodeLink(
  target: CodeProjectTarget,
): CodeLinkState & { open(): Promise<void> } {
  const key = `${target.workspaceId}/${target.projectId}`;
  const state = useCodeLinkStore((s) => s.links[key] ?? IDLE_LINK);
  const open = useOpenSourceProject();
  return { ...state, open: () => open(target) };
}
