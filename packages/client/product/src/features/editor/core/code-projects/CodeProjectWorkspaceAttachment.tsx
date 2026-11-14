import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { browserMatchesAddress } from '../browser/browserContent';
import { getCurrentDoc } from '../engine/currentDoc';
import {
  useEditorTabsOwner,
  useOptionalEditorTabsOwner,
} from '../hooks/useEditorTabs';
import {
  useEditorSpace,
  type EditorPaneContent,
} from '../workspace/EditorSpaceContext';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';

/** The current workspace owns preview openings for in-app agents. */
export function CodeProjectWorkspaceAttachment({
  document,
}: {
  document: WorkspaceDoc;
}) {
  const owner = useOptionalEditorTabsOwner();
  const editor = useEditorSpace();
  return owner &&
    editor &&
    getClientHost().localAi?.registerCodeProjectWorkspace ? (
    <BoundAttachment key={document.id} document={document} />
  ) : null;
}

function BoundAttachment({ document }: { document: WorkspaceDoc }) {
  const auth = useOptionalAuthServices();
  const editor = useEditorSpace()!;
  const owner = useEditorTabsOwner();
  const identity = useWorkspaceViewIdentity();
  useMountEffect(() => {
    const snapshot = auth?.session.getSnapshot();
    if (snapshot?.status !== 'authenticated') return;
    const principalId = snapshot.principal.userId;
    return getClientHost().localAi?.registerCodeProjectWorkspace?.(
      document.id,
      principalId,
      async (project, signal) => {
        signal.throwIfAborted();
        const current = auth?.session.getSnapshot();
        const workspace = owner.controller.getSnapshot();
        if (
          current?.status !== 'authenticated' ||
          current.principal.userId !== principalId ||
          getCurrentDoc() !== document ||
          (workspace.contextWorkspaceKey ?? workspace.contextWorkspaceId) !==
            identity.key ||
          project.workspaceId !== document.id
        )
          throw new Error('workspace-unavailable: preview workspace changed');
        assertWorkspaceCanEdit(document);
        const ref = {
          id: project.id,
          name: project.name,
          workspaceId: document.id,
        };
        const matches = (content: EditorPaneContent | null) =>
          content !== null &&
          !content.adapter.signal.aborted &&
          content.adapter.browser?.workspaceId === ref.workspaceId &&
          content.adapter.browser.codeProject?.id === ref.id;
        const code = editor.isCodePresentationActive();
        const contents = editor.getContents(identity.key);
        const hasProjectPreview = contents.some(matches);
        const url =
          project.runtime?.phase === 'ready' ? project.runtime.url : null;
        if (url && !hasProjectPreview) {
          const existing = contents.find(
            ({ adapter }) =>
              !adapter.signal.aborted &&
              adapter.browser?.workspaceId === ref.workspaceId &&
              (!code || adapter.descriptor.paneId === 'presentation') &&
              browserMatchesAddress(adapter, url),
          );
          if (
            existing &&
            (!code ||
              editor.selectCodeBrowser(existing.adapter.descriptor.viewId))
          ) {
            await existing.adapter.browser?.getSession()?.reload();
            return;
          }
        }
        if (code) {
          if (
            !matches(editor.getPresentedContent()) &&
            !editor.openCodeProjectPreview(
              ref,
              project.connected === true,
              true,
            )
          )
            throw new Error('The project preview could not be opened.');
        } else if (!hasProjectPreview) {
          // An agent can repair a Design preview the user opened without navigating.
          return;
        }
        owner.previews.entry(ref).opened(project);
      },
    );
  });
  return null;
}
