import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '../engine/currentDoc';
import { useEditorTabActions } from '../hooks/useEditorTabActions';
import {
  useEditorTabsOwner,
  useOptionalEditorTabsOwner,
} from '../hooks/useEditorTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { useWorkspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import type { ExternalPreviewOutcome } from './openPreviewExternally';

/** The current workspace owns preview openings for both native agent and MCP calls. */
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

/** The agent learns whether the system browser really opened the preview. */
async function untilOpened(
  opening: Promise<ExternalPreviewOutcome>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const outcome = await new Promise<ExternalPreviewOutcome>(
    (resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      opening.then((result) => {
        signal.removeEventListener('abort', abort);
        resolve(result);
      }, reject);
    },
  );
  if (!outcome.ok)
    throw new Error('The project preview could not be opened.');
}

function BoundAttachment({ document }: { document: WorkspaceDoc }) {
  const auth = useOptionalAuthServices();
  const actions = useEditorTabActions();
  const owner = useEditorTabsOwner();
  const identity = useWorkspaceViewIdentity();
  useMountEffect(() => {
    const snapshot = auth?.session.getSnapshot();
    if (snapshot?.status !== 'authenticated') return;
    const principalId = snapshot.principal.userId;
    return getClientHost().localAi?.registerCodeProjectWorkspace?.(
      document.id,
      principalId,
      (project, signal) => {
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
        const external = actions.openCodeProjectExternally(
          ref,
          project,
          signal,
        );
        if (external) return untilOpened(external, signal);
        if (!actions.openCodeProject(ref))
          throw new Error('The project preview could not be opened.');
        owner.previews.entry(ref).opened(project);
      },
    );
  });
  return null;
}
