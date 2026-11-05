import { getClientHost } from '@/platform';
import type { AgentChatAction } from '@repo/api-contracts';
import {
  useOptionalWorkspaceDoc,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useOptionalEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { resolveFocusFrame } from '@/features/focus-mode/core/resolveFocusFrame';
import { useFocusMode } from '@/features/focus-mode/core/hooks/useFocusMode';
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
}: Readonly<{ artifact: ChatComponentArtifact }>) {
  const document = useWorkspaceDoc();
  const projects = useWorkspaceProjects(document.id);
  const tabs = useEditorTabActions();
  const focus = useFocusMode();
  const execute = async (action: AgentChatAction): Promise<void> => {
    if (getCurrentDoc() !== document)
      throw new Error('This document is no longer active.');
    switch (action.type) {
      case 'connect-project':
        await projects.attach(action.directory);
        return;
      case 'open-browser':
        if (!tabs.openBrowser('side', action.url))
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
      externalBrowsers={getClientHost().browser?.externalBrowsers}
    />
  );
}
