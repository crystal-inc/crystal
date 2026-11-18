import { useState } from 'react';
import { getClientHost } from '@/platform';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  useEditorTabsOwner,
  useOptionalEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import type { WorkspaceProject } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import {
  codeProjectPreviewFromStatus,
  sameCodeProjectPreview,
} from '@/features/editor/core/code-projects/codeProjectPreviews';
import { repositoryKey } from '@/features/editor/core/code-projects/workspaceProjectSource';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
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
  const owner = useEditorTabsOwner();
  const editor = useEditorSpace();
  const [connectedProjectId, setConnectedProjectId] = useState<string>();
  const execute = async (
    action: ChatComponentArtifact['action'],
  ): Promise<void> => {
    if (getCurrentDoc() !== document)
      throw new Error('This document is no longer active.');
    switch (action.type) {
      case 'open-code-mode': {
        const { projectId, previewAttemptId } = action;
        if (
          !editor?.isCodePresentationActive() ||
          !projectId ||
          !previewAttemptId
        )
          onOpenCodeMode?.();
        const host = getClientHost().localAi;
        if (!editor || !projectId || !previewAttemptId || !host?.codeProject)
          return;
        const activation = editor.getCodeActivationRevision();
        const isCurrent = () =>
          getCurrentDoc() === document &&
          editor.isCodePresentationActive() &&
          editor.getCodeActivationRevision() === activation;
        const readReadyAttempt = async () => {
          const result = await host.codeProject!(
            document.id,
            { action: 'preview_status', projectId, includeRecipe: true },
            crypto.randomUUID(),
          ).catch(() => undefined);
          if (!result || !('project' in result)) return undefined;
          const { project } = result;
          if (
            project.id !== projectId ||
            project.workspaceId !== document.id ||
            project.status !== 'ready' ||
            project.runtime?.phase !== 'ready' ||
            project.runtime.attemptId !== previewAttemptId ||
            !project.runtime.url
          )
            return undefined;
          return {
            project,
            reference: codeProjectPreviewFromStatus(result, document.id),
          };
        };
        const ready = await readReadyAttempt();
        if (!isCurrent()) return;
        const opened =
          ready &&
          (await editor.openCodeProjectPreview(
            ready.reference,
            ready.project.connected === true,
            true,
            undefined,
            async () => {
              const latest = await readReadyAttempt();
              if (
                !isCurrent() ||
                !latest ||
                !sameCodeProjectPreview(latest.reference, ready.reference)
              )
                return false;
              owner.previews
                .entry(ready.reference)
                .expectReadyAttempt(previewAttemptId);
              return true;
            },
          ));
        if (!opened && isCurrent())
          throw new Error('This preview attempt is no longer running.');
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
      case 'open-browser': {
        const opened = editor?.isCodePresentationActive()
          ? editor.openCodeBrowserAddress(action.url)
          : tabs.openBrowser('main', action.url);
        if (!opened) throw new Error('The browser is unavailable.');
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
