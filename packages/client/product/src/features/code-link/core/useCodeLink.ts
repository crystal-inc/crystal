import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useEditorNavigationIntent } from '@/features/editor/core/hooks/useEditorNavigationIntent';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';
import { revealOpeningView } from '@/features/editor/core/operations/viewport/frameOpeningView';
import { sourcePageFraming } from '../application/sourcePageCamera';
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
import { currentOpenFile } from './openFile';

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

/**
 * Opens a screen of a project. The editor shows its page through that page's
 * camera; a screen already on the canvas is brought back into view.
 */
export function useOpenSourcePage() {
  const doc = useWorkspaceDoc();
  const actions = useEditorTabActions();
  const scopedSession = useOptionalCanvasSession();
  return useCallback(
    (pageId: string, title: string) => {
      const page = doc.getPage(pageId);
      if (getCurrentDoc() !== doc || !page) return;
      const session = scopedSession ?? mainCanvasSession.read()?.session;
      const { state } = session?.binding ?? {};
      const shown =
        session?.document === doc &&
        state?.page.getState().activePageId === pageId;
      actions.openPage(doc.id, pageId, title);
      if (shown && state)
        revealOpeningView(
          state,
          page.sceneGraph,
          sourcePageFraming(doc, pageId),
        );
    },
    [actions, doc, scopedSession],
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
      if (getCurrentDoc() !== doc) return;
      const file = currentOpenFile(target.workspaceId);
      if (!file) return;
      const { signal } = file;
      const active = () => !signal.aborted;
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
                readProjectSources(
                  target,
                  localAi?.codeProject?.bind(localAi),
                  signal,
                ),
          isCurrent: active,
          confirmRefresh,
          onStep: (step) => {
            if (active()) update(key, { step });
          },
        });
        if (!active()) return;
        if (!design.pages.length) {
          update(key, { phase: 'linked', step: null });
          // also when the panel that asks was closed before the question came
          notify(`The screens of ${target.name} were not refreshed.`, {
            severity: 'info',
          });
          return;
        }
        update(key, { phase: 'linked', step: null, design });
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
        if (!active()) return;
        const message = error instanceof Error ? error.message : String(error);
        update(key, { phase: 'failed', step: null, error: message });
        notify(message, { severity: 'error', durationMs: 10_000 });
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
