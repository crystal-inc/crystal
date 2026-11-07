import { useState } from 'react';
import { getClientHost } from '@/platform';
import type { AgentChatAction } from '@repo/api-contracts';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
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
  connectedProject?: WorkspaceProject;
  onConnectProject?: (
    directory: string,
  ) => Promise<WorkspaceProject | undefined>;
  onConnectRepository?: (
    repositoryUrl: string,
  ) => Promise<WorkspaceProject | undefined>;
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
    ('repositoryUrl' in action && !handlers.onConnectRepository)
  )
    return <AgentChatComponent artifact={artifact} />;
  return <WorkspaceAction artifact={artifact} {...handlers} />;
}

function WorkspaceAction({
  artifact,
  onOpenCodeMode,
  onOpenDesignMode,
  onConnectProject,
  onConnectRepository,
  onChooseProject,
  connectedProject,
}: Readonly<{ artifact: ChatComponentArtifact } & WorkspaceActionHandlers>) {
  const document = useWorkspaceDoc();
  const tabs = useEditorTabActions();
  const focus = useFocusMode();
  const [connectedProjectId, setConnectedProjectId] = useState<string>();
  const execute = async (action: AgentChatAction): Promise<void> => {
    if (getCurrentDoc() !== document)
      throw new Error('This document is no longer active.');
    switch (action.type) {
      case 'open-code-mode':
        onOpenCodeMode?.();
        return;
      case 'open-design-mode':
        onOpenDesignMode?.();
        return;
      case 'connect-project': {
        const project =
          'directory' in action
            ? await onConnectProject?.(action.directory)
            : await onConnectRepository?.(action.repositoryUrl);
        if (project) setConnectedProjectId(project.id);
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
      connected={
        !!connectedProject &&
        (connectedProject.id === connectedProjectId ||
          matchesConnection(artifact.action, connectedProject))
      }
      errorAction={
        artifact.action.type === 'connect-project' && onChooseProject
          ? { label: 'Choose another source', onClick: onChooseProject }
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
    const normalized = (url: string) =>
      url
        .toLowerCase()
        .replace(/\/$/, '')
        .replace(/\.git$/, '');
    return (
      normalized(action.repositoryUrl) === normalized(project.repositoryUrl)
    );
  }
  return false;
}
