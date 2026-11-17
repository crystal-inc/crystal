import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { browserMatchesAddress } from '../browser/browserContent';
import {
  codeProjectPreviewReference,
  sameCodeProjectPreview,
} from './codeProjectPreviews';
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
        const ref = codeProjectPreviewReference(project, document.id);
        const matches = (content: EditorPaneContent | null) =>
          content !== null &&
          !content.adapter.signal.aborted &&
          content.adapter.browser?.workspaceId === ref.workspaceId &&
          sameCodeProjectPreview(content.adapter.browser.codeProject, ref);
        const code = editor.isCodePresentationActive();
        const contents = editor.getContents(identity.key);
        const existingProjectPreview = code
          ? editor.getCodeProjectPreview(ref)
          : contents.find(matches);
        if (code) {
          if (
            !existingProjectPreview &&
            !(await editor.openCodeProjectPreview(
              ref,
              project.connected === true,
              true,
              signal,
            ))
          )
            throw new Error('The project preview could not be opened.');
        } else if (!existingProjectPreview) {
          // Repair an already-open Design browser without navigating the editor.
          const url =
            project.runtime?.phase === 'ready' ? project.runtime.url : null;
          const browser =
            url &&
            contents.find(
              ({ adapter }) =>
                !adapter.signal.aborted &&
                adapter.browser?.workspaceId === ref.workspaceId &&
                browserMatchesAddress(adapter, url),
            );
          if (browser) await browser.adapter.browser?.getSession()?.reload();
          return;
        }
        signal.throwIfAborted();
        owner.previews.entry(ref).opened(project);
      },
    );
  });
  return null;
}
