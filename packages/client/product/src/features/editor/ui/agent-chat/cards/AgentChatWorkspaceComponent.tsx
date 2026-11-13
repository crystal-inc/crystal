import { useState } from 'react';
import { getClientHost } from '@/platform';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { repositoryKey } from '@/features/editor/core/code-projects/workspaceProjectSource';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { resolveFocusFrame } from '@/features/focus-mode/core/resolveFocusFrame';
import { useFocusMode } from '@/features/focus-mode/core/hooks/useFocusMode';
import {
  AgentChatComponent,
  type ChatComponentArtifact,
} from '../AgentChatComponent';

type WorkspaceActionHandlers = {
  onOpenCodeMode?: () => void;
  onOpenDesignMode?: () => void;
  onChooseProject?: () => void;
  connectedProjects?: readonly WorkspaceProject[];
  onConnectProject?: (
    directory: string,
  ) => Promise<WorkspaceProject | undefined>;
  onRepositoryLink?: (repositoryUrl: string) => void;
};

/** A historic card is bound to its document, never whichever workspace is now foreground. */
export function AgentChatWorkspaceComponent({
  artifact,
  documentId,
  ...handlers
}: Readonly<
  {
    artifact: ChatComponentArtifact;
    documentId: string;
  } & WorkspaceActionHandlers
>) {
  const document = useOptionalWorkspaceDoc();
  const owner = useOptionalEditorTabsOwner();
  const action = artifact.action;
  if (
    !document ||
    document.id !== documentId ||
    !owner ||
    (action.type === 'open-code-mode' && !handlers.onOpenCodeMode) ||
    (action.type === 'open-design-mode' && !handlers.onOpenDesignMode) ||
    ('directory' in action && !handlers.onConnectProject) ||
    ('repositoryUrl' in action && !handlers.onRepositoryLink)
  )
    return <AgentChatComponent artifact={artifact} />;
  return <WorkspaceAction artifact={artifact} {...handlers} />;
}

function WorkspaceAction({
  artifact,
  onOpenCodeMode,
  onOpenDesignMode,
  onConnectProject,
  onRepositoryLink,
  onChooseProject,
  connectedProjects = [],
}: Readonly<{ artifact: ChatComponentArtifact } & WorkspaceActionHandlers>) {
  const document = useWorkspaceDoc();
  const tabs = useEditorTabActions();
  const editor = useEditorSpace();
  const focus = useFocusMode();
  const [connectedProjectId, setConnectedProjectId] = useState<string>();
  const execute = async (
    action: ChatComponentArtifact['action'],
  ): Promise<void> => {
    if (getCurrentDoc() !== document)
      throw new Error('This document is no longer active.');
    switch (action.type) {
      case 'open-code-mode': {
        if (!action.projectId) {
          onOpenCodeMode?.();
          return;
        }
        const result = await getClientHost().localAi?.codeProject?.(
          document.id,
          { action: 'get', projectId: action.projectId },
          crypto.randomUUID(),
        );
        if (getCurrentDoc() !== document)
          throw new Error('This document is no longer active.');
        const project = result && 'project' in result ? result.project : null;
        if (
          !project ||
          project.id !== action.projectId ||
          project.workspaceId !== document.id ||
          project.status !== 'ready'
        )
          throw new Error('This project is no longer available.');
        onOpenCodeMode?.();
        if (
          !editor?.openCodeProjectPreview(
            { id: project.id, name: project.name, workspaceId: document.id },
            project.connected === true,
          )
        )
          throw new Error('The project preview could not be opened.');
        return;
      }
      case 'open-design-mode':
        onOpenDesignMode?.();
        return;
      case 'connect-project': {
        if ('directory' in action) {
          const project = await onConnectProject?.(action.directory);
          if (project) setConnectedProjectId(project.id);
        } else if ('repositoryUrl' in action) {
          onRepositoryLink?.(action.repositoryUrl);
        }
        return;
      }
      case 'open-browser':
        if (!tabs.openBrowser('main', action.url))
          throw new Error('The browser is unavailable.');
        return;
      case 'open-focus': {
        const page = document.getPage(action.pageId);
        const frameId = page
          ? resolveFocusFrame([action.nodeId], page.sceneGraph)
          : null;
        if (!page || !frameId)
          throw new Error('This frame is no longer available.');
        tabs.openPage(document.id, page.id, page.name);
        focus.enter(frameId);
        return;
      }
    }
  };
  return (
    <AgentChatComponent
      artifact={artifact}
      onAction={execute}
      connected={connectedProjects.some(
        (project) =>
          project.id === connectedProjectId ||
          matchesConnection(artifact.action, project),
      )}
      errorAction={
        artifact.action.type === 'connect-project' &&
        'directory' in artifact.action &&
        onChooseProject
          ? { label: 'Choose folder', onClick: onChooseProject }
          : undefined
      }
      externalBrowsers={getClientHost().browser?.externalBrowsers}
    />
  );
}

function matchesConnection(
  action: ChatComponentArtifact['action'],
  project: WorkspaceProject,
) {
  if (action.type !== 'connect-project') return false;
  if ('directory' in action) return action.directory === project.directory;
  if ('repositoryUrl' in action && project.repositoryUrl) {
    return (
      repositoryKey(action.repositoryUrl) ===
      repositoryKey(project.repositoryUrl)
    );
  }
  return false;
}
