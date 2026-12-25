import { useCallback, useSyncExternalStore } from 'react';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AgentUserAnswer } from '@repo/api-contracts';
import { EMPTY_AGENT_USER_REQUESTS } from '../application/agentUserRequestsRegistry';
import { useAgentSessionService } from '../context/AgentSessionContext';

const noSubscription = () => () => {};

/** A null session includes drafts and conversations whose journal is hosted. */
export function useAgentUserRequests(sessionId: string | null) {
  const { userRequests } = useAgentSessionService();
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionId === null || !userRequests
        ? noSubscription()
        : userRequests.subscribe(sessionId, listener),
    [sessionId, userRequests],
  );
  const read = () =>
    sessionId === null || !userRequests
      ? EMPTY_AGENT_USER_REQUESTS
      : userRequests.getSnapshot(sessionId);
  const pending = useSyncExternalStore(subscribe, read, read);
  const answer = useCallback(
    (
      requestId: string,
      answer: AgentUserAnswer,
      attachments?: readonly AiAttachmentRef[],
    ) =>
      sessionId === null || !userRequests
        ? Promise.resolve('gone' as const)
        : userRequests.answer(sessionId, requestId, answer, attachments),
    [sessionId, userRequests],
  );
  return { pending, answer };
}
