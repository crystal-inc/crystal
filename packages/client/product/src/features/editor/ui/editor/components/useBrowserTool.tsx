import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost } from '@/platform';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { assertWorkspaceCanEdit } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { createBrowserContent } from '@/features/editor/core/browser/browserContent';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { BrowserView } from './BrowserView';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  persistWorkspaceRef,
  storedWorkspaceRefKey,
} from '@/features/workspace-runtime/storedWorkspaceRef';

/** Workspace attachment owns the same executor for in-app agents and MCP. */
export function useBrowserTool(document: WorkspaceDoc) {
  const editor = useEditorSpace();
  const auth = useOptionalAuthServices();
  const reference = getWorkspaceDocumentRef(document);
  const [execute] = useState(() =>
    editor && getClientHost().browser
      ? createBrowserToolExecution({
          workspaceId: document.id,
          ...(reference
            ? {
                workspaceKey: storedWorkspaceRefKey(
                  persistWorkspaceRef(reference),
                ),
              }
            : {}),
          editor: {
            ...editor,
            getFocusedViewId: () => editor.space.getFocusedViewId(),
          },
          assertAccess: () => {
            if (getCurrentDoc() !== document)
              throw new Error(
                'workspace-unavailable: browser workspace changed',
              );
            assertWorkspaceCanEdit(document);
          },
          create: (url, viewId) =>
            createBrowserContent(
              getClientHost().browser,
              (request) => <BrowserView request={request} />,
              url,
              { viewId, workspaceId: document.id },
            ),
        })
      : undefined,
  );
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
