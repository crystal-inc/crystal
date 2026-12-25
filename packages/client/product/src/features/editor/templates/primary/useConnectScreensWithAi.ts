import { use } from 'react';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { WorkSpaceContext } from './WorkSpaceContext';

/** What the agent is asked to do; the user reads and sends it themselves. */
export const CONNECT_SCREENS_PROMPT =
  'Connect the screens on this page into a clickable prototype: link the buttons and links to the screens they lead to, add Back where a screen returns, open sheets and dialogs as overlays, and set a flow start on the first screen.';

/**
 * The flow list's "Connect screens with AI": a new chat with the prompt
 * waiting in its composer, ahead of anything typed there and not sent yet.
 * `undefined` where there is no agent to ask (no
 * work space, no agent service, or no chat can be started).
 */
export function useConnectScreensWithAi(): (() => void) | undefined {
  const workSpace = use(WorkSpaceContext);
  const service = useOptionalAgentSessionService();
  // The draft the new chat's composer reads, never the raw document id.
  const documentKey = useAgentDocumentKey(workSpace?.documentId);
  if (!workSpace || !service || !workSpace.canCreateChat) return undefined;
  return () => {
    workSpace.newChat();
    service.drafts.get(documentKey, null).prependText(CONNECT_SCREENS_PROMPT);
  };
}
