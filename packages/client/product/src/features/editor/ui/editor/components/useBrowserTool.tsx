import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost, normalizeBrowserUrl } from '@/platform';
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
  const [tools] = useState(() => {
    if (!editor || !browserHost) return;
    const reference = binding?.ref ?? getWorkspaceDocumentRef(document);
    if (reference && reference.workspaceId !== document.id) return;
    const workspaceKey = workspaceViewIdentity(document.id, reference).key;
    const assertAccess = () => {
      if (document.ydoc.isDestroyed || canvas?.signal.aborted)
        throw new Error('workspace-unavailable: browser workspace closed');
      assertWorkspaceCanEdit(document);
    };
    const execute = createBrowserToolExecution({
      workspaceId: document.id,
      workspaceKey,
      editor: {
        ...editor,
        getMaximizedPaneId: () =>
          editor.layoutOwner.getSnapshot().maximizedPaneId,
        getFocusedViewId: () => editor.space.getFocusedViewId(),
      },
      assertAccess,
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
    return {
      execute,
      async inspect(rawUrl: string, operationId: string, signal?: AbortSignal) {
        const assertCurrent = () => {
          signal?.throwIfAborted();
          assertAccess();
          if (editor.getWorkspaceKey() !== workspaceKey)
            throw new Error(
              'workspace-unavailable: open this workspace before using browser',
            );
        };
        assertCurrent();
        if (!browserHost.captureScreenshot)
          throw new Error(
            'capture-unavailable: this browser cannot inspect a hidden page',
          );
        const url = normalizeBrowserUrl(rawUrl);
        const screenshot = await browserHost.captureScreenshot({
          url,
          viewport: { width: 1440, height: 900, pixelRatio: 1 },
          ...(signal ? { signal } : {}),
        });
        assertCurrent();
        if (!screenshot.ok)
          throw new Error(`${screenshot.error}: ${screenshot.message}`);
        return {
          result: {
            viewId: operationId,
            url,
            title: new URL(url).host,
            loading: false,
            visible: false,
            focused: false,
          },
          image: screenshot.image,
        };
      },
    };
  });
  useMountEffect(() => {
    const snapshot = auth?.session.getSnapshot();
    if (!tools || snapshot?.status !== 'authenticated') return;
    const principalId = snapshot.principal.userId;
    const assertCurrentPrincipal = () => {
      const current = auth?.session.getSnapshot();
      if (
        current?.status !== 'authenticated' ||
        current.principal.userId !== principalId
      )
        throw new Error('workspace-unavailable: browser account changed');
    };
    return getClientHost().localAi?.registerBrowserWorkspace?.(
      document.id,
      principalId,
      (input, operationId, signal) => {
        assertCurrentPrincipal();
        // Legacy requests can still open a new tab explicitly.
        const legacyNewTab = input.action === 'open' && !input.viewId;
        return tools.execute(
          input,
          operationId,
          signal,
          legacyNewTab ? 'foreground' : 'background',
        );
      },
      (url, operationId, signal) => {
        assertCurrentPrincipal();
        return tools.inspect(url, operationId, signal);
      },
    );
  });
  return tools?.execute;
}
