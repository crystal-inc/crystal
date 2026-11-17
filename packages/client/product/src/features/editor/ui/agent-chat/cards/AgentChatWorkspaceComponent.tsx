import { getClientHost } from '@/platform';
import {
  readCodeProjectPreviewReference,
  type AgentChatAction,
} from '@repo/api-contracts';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { CurrentChatComponentArtifact } from '@/features/agent/domain/agentArtifacts';
import {
  AgentChatComponent,
  type ChatComponentArtifact,
} from '../AgentChatComponent';

/** A historic card is bound to its document, never whichever workspace is now foreground. */
export function AgentChatWorkspaceComponent({
  artifact,
  documentId,
}: Readonly<{ artifact: ChatComponentArtifact; documentId: string }>) {
  const document = useOptionalWorkspaceDoc();
  const owner = useOptionalEditorTabsOwner();
  if (!document || document.id !== documentId || !owner)
    return <AgentChatComponent artifact={artifact} />;
  return <WorkspaceAction artifact={artifact} />;
}

function WorkspaceAction({
  artifact,
}: Readonly<{ artifact: CurrentChatComponentArtifact }>) {
  const document = useWorkspaceDoc();
  const projects = useWorkspaceProjects(document.id);
  const tabs = useEditorTabActions();
  const projectId =
    artifact.action.type === 'open-browser'
      ? readCodeProjectPreviewReference(artifact.references)
      : undefined;
  const execute = async (action: AgentChatAction): Promise<void> => {
    if (getCurrentDoc() !== document)
      throw new Error('This document is no longer active.');
    switch (action.type) {
      case 'connect-project':
        await projects.attach(action.directory);
        return;
      case 'open-browser':
        if (projectId) {
          const result = await getClientHost().localAi?.codeProject?.(
            document.id,
            { action: 'get', projectId },
            crypto.randomUUID(),
          );
          if (getCurrentDoc() !== document)
            throw new Error('This document is no longer active.');
          const project =
            result && 'project' in result ? result.project : undefined;
          if (
            !project ||
            project.id !== projectId ||
            project.workspaceId !== document.id
          )
            throw new Error(
              'This project preview is unavailable on this device.',
            );
          if (
            !tabs.openCodeProject({
              id: project.id,
              name: project.name,
              workspaceId: document.id,
            })
          )
            throw new Error('The project preview could not be opened.');
          return;
        }
        if (!tabs.openBrowser('main', action.url))
          throw new Error('The browser is unavailable.');
        return;
    }
  };
  return (
    <AgentChatComponent
      artifact={artifact}
      onAction={execute}
      externalBrowsers={getClientHost().browser?.externalBrowsers}
    />
  );
}
