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
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { BrowserView } from './BrowserView';

/** Workspace attachment owns the same executor for in-app agents and MCP. */
export function useBrowserTool(document: WorkspaceDoc) {
  const editor = useEditorSpace();
  const auth = useOptionalAuthServices();
  const binding = useOptionalWorkspaceDocumentBinding();
  const canvas = useOptionalCanvasSession();
  const browserHost = getClientHost().browser;
  const [execute] = useState(() => {
    if (!editor || !browserHost) return;
    const reference = binding?.ref ?? getWorkspaceDocumentRef(document);
    if (reference && reference.workspaceId !== document.id) return;
    return createBrowserToolExecution({
      workspaceId: document.id,
      workspaceKey: workspaceViewIdentity(document.id, reference).key,
      editor: {
        ...editor,
        getMaximizedPaneId: () =>
          editor.layoutOwner.getSnapshot().maximizedPaneId,
        getFocusedViewId: () => editor.space.getFocusedViewId(),
      },
      assertAccess: () => {
        if (document.ydoc.isDestroyed || canvas?.signal.aborted)
          throw new Error('workspace-unavailable: browser workspace closed');
        assertWorkspaceCanEdit(document);
      },
      create: (url, viewId, paneId) =>
        createBrowserContent(
          browserHost,
          (request) => <BrowserView request={request} />,
          url,
          {
            viewId,
            workspaceId: document.id,
            paneId,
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
        // Current agents capture new URLs before reaching the tab executor.
        // The old open-without-viewId request retains its existing client behavior.
        const legacyNewTab = input.action === 'open' && !input.viewId;
        return execute(
          input,
          operationId,
          signal,
          legacyNewTab ? 'foreground' : 'background',
        );
      },
    );
  });
  return execute;
}
