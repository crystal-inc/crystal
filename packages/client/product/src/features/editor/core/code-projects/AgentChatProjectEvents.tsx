import { useMountEffect } from '@repo/shared/react';
import { useAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useCodeProjectOwnerId } from './useCodeProjectOwnerId';

/** All document sessions publish here, even when a different chat is displayed. */
export function AgentChatProjectEvents(props: {
  documentId: string;
  refresh(): Promise<void>;
}) {
  const ownerId = useCodeProjectOwnerId();
  return (
    <ProjectChanges
      key={JSON.stringify([ownerId, props.documentId])}
      {...props}
    />
  );
}

function ProjectChanges({
  documentId,
  refresh,
}: {
  documentId: string;
  refresh(): Promise<void>;
}) {
  const service = useAgentSessionService();
  useMountEffect(() =>
    service.subscribeProjectChanges(documentId, () => {
      void refresh().catch(() => undefined);
    }),
  );
  return null;
}
