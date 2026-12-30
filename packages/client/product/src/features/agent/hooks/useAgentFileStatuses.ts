import { useSyncExternalStore } from 'react';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import type { AgentFileStatusReader } from '../application/agentFileStatuses';
import { useOptionalAgentSessionService } from '../context/AgentSessionContext';
import type { AgentFileStatus } from '../domain/agentFileStatus';

const noSubscription = () => () => {};
const noStatus: AgentFileStatusReader = () => undefined;
const readNoStatus = () => noStatus;

/** What the agent is up to in each file of the open library; it works only in local ones. */
export function useAgentFileStatuses(): (
  documentId: string,
) => AgentFileStatus | undefined {
  const statuses = useOptionalAgentSessionService()?.work?.statuses;
  const origin = useOptionalWorkspaceCatalog()?.origin;
  const statusOf = useSyncExternalStore(
    statuses?.subscribe ?? noSubscription,
    statuses?.getSnapshot ?? readNoStatus,
  );
  return (documentId) =>
    origin?.kind === 'local'
      ? statusOf({ documentId, libraryId: origin.libraryId })
      : undefined;
}
