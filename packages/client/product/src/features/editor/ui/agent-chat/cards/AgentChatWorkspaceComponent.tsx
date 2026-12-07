import { getClientHost } from '@/platform';
import { normalizeBrowserUrl } from '@/platform/BrowserHost';
import {
  readCodeProjectPreviewReference,
  type AgentChatAction,
} from '@repo/api-contracts';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  useEditorTabsOwner,
  useOptionalEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/mutations/useWorkspaceProjects';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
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
  const identity = useWorkspaceViewIdentity();
  const editor = useEditorSpace();
  const owner = useEditorTabsOwner();
  const auth = useOptionalAuthServices();
  const projects = useWorkspaceProjects(document.id);
  const tabs = useEditorTabActions();
  const projectId =
    artifact.action.type === 'open-browser'
      ? readCodeProjectPreviewReference(artifact.references)
      : undefined;
  const assertCurrentDocument = () => {
    const workspace = owner.controller.getSnapshot();
    if (
      getCurrentDoc() !== document ||
      (workspace.contextWorkspaceKey ?? workspace.contextWorkspaceId) !==
        identity.key
    )
      throw new Error('This document is no longer active.');
  };
  const currentProjectSession = () => {
    const session = auth?.session.getSnapshot();
    if (!session) return;
    if (
      session.status !== 'authenticated' ||
      session.principal.userId !== owner.ownerId
    )
      throw new Error('This account is no longer active.');
    return session.principal.sessionId;
  };
  const resolveProject = async (id: string) => {
    assertCurrentDocument();
    const session = currentProjectSession();
    const result = await getClientHost().localAi?.codeProject?.(
      document.id,
      { action: 'get', projectId: id },
      crypto.randomUUID(),
    );
    assertCurrentDocument();
    if (currentProjectSession() !== session)
      throw new Error('This account is no longer active.');
    const project = result && 'project' in result ? result.project : undefined;
    if (project?.id !== id || project.workspaceId !== document.id)
      throw new Error('This project preview is unavailable on this device.');
    return project;
  };
  const resolveBrowserUrl = projectId
    ? async () => {
        const { runtime } = await resolveProject(projectId);
        if (runtime?.phase !== 'ready' || !runtime.url)
          throw new Error('Open the project preview in Crystal first.');
        return normalizeBrowserUrl(runtime.url);
      }
    : undefined;
  const execute = async (action: AgentChatAction): Promise<void> => {
    assertCurrentDocument();
    switch (action.type) {
      case 'connect-project':
        await projects.attach(action.directory);
        return;
      case 'open-browser':
        if (projectId) {
          const project = await resolveProject(projectId);
          const ref = {
            id: project.id,
            name: project.name,
            workspaceId: document.id,
          };
          const external = editor && tabs.openCodeProjectExternally(ref);
          const opened = external
            ? (await external).ok
            : tabs.openCodeProject(ref);
          if (!opened)
            throw new Error('The project preview could not be opened.');
          return;
        }
        if (!(await tabs.openBrowserPreview(action.url)))
          throw new Error('The browser is unavailable.');
        return;
    }
  };
  return (
    <AgentChatComponent
      artifact={artifact}
      onAction={execute}
      resolveBrowserUrl={resolveBrowserUrl}
      externalBrowsers={getClientHost().browser?.externalBrowsers}
    />
  );
}
