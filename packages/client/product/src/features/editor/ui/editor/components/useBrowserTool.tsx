import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost } from '@/platform';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useOptionalWorkspaceDocumentBinding } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { assertWorkspaceCanEdit } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { placeBrowserPageOnCanvas } from '@/features/editor/core/browser/placeBrowserPageOnCanvas';
import { mainCanvasSession } from '@/features/editor/core/workspace/currentMainCanvasSession';

/** Workspace attachment owns the same executor for in-app agents and MCP. */
export function useBrowserTool(document: WorkspaceDoc) {
  const editor = useEditorSpace();
  const auth = useOptionalAuthServices();
  const binding = useOptionalWorkspaceDocumentBinding();
  const canvas = useOptionalCanvasSession();
  const browserHost = getClientHost().browser;
  const [execute] = useState(() => {
    if (!editor || !browserHost?.capturePage || !browserHost.captureScreenshot)
      return;
    const reference = binding?.ref ?? getWorkspaceDocumentRef(document);
    if (reference && reference.workspaceId !== document.id) return;
    const workspaceKey = workspaceViewIdentity(document.id, reference).key;
    return createBrowserToolExecution({
      host: browserHost,
      assertAccess: () => {
        if (document.ydoc.isDestroyed || canvas?.signal.aborted)
          throw new Error('workspace-unavailable: browser workspace closed');
        assertWorkspaceCanEdit(document);
        if (editor.getWorkspaceKey() !== workspaceKey)
          throw new Error(
            'workspace-unavailable: open this workspace before using browser',
          );
      },
      // The page lands on a page of this workspace exactly as Import from web lands it.
      placeOnCanvas: ({ url, selector, pageId }, signal) =>
        placeBrowserPageOnCanvas(
          () => ({
            doc: document,
            activePageId: () => {
              const session = mainCanvasSession.read()?.session;
              return session?.document === document
                ? session.binding.state.page.getState().activePageId
                : null;
            },
          }),
          { page: { url }, capturer: browserHost },
          {
            signal,
            pixelRatio: window.devicePixelRatio || 1,
            ...(selector !== undefined ? { selector } : {}),
            ...(pageId !== undefined ? { pageId } : {}),
          },
        ),
    });
  });
  useMountEffect(() => {
    const snapshot = auth?.session.getSnapshot();
    if (!execute || snapshot?.status !== 'authenticated') return;
    const principalId = snapshot.principal.userId;
    return getClientHost().localAi?.registerBrowserWorkspace?.(
      document.id,
      principalId,
      (input, operationId, signal) => {
        const current = auth?.session.getSnapshot();
        if (
          current?.status !== 'authenticated' ||
          current.principal.userId !== principalId
        )
          throw new Error('workspace-unavailable: browser account changed');
        return execute(input, operationId, signal);
      },
    );
  });
  return execute;
}
