import { useRef, useState } from 'react';
import { type AgentUserAnswer } from '@repo/api-contracts';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import type { AgentChatActions } from '../domain/agentChatView';

/** An in-flight answer is exclusive and a settled request cannot be answered twice. */
export function useAgentRequestAnswer(
  requestId: string,
  answerRequest: AgentChatActions['answerRequest'],
) {
  const sending = useRef(false);
  const [state, setState] = useState<'ready' | 'sending' | 'settled'>('ready');
  function submit(
    answer: AgentUserAnswer,
    attachments?: readonly AiAttachmentRef[],
  ) {
    if (!answerRequest || sending.current) return;
    sending.current = true;
    setState('sending');
    const sent = attachments?.length
      ? answerRequest(requestId, answer, attachments)
      : answerRequest(requestId, answer);
    void sent.then(
      () => setState('settled'),
      () => {
        sending.current = false;
        setState('ready');
      },
    );
  }
  return { state, submit };
}
