import { useAgentDocumentKey } from '../hooks/useAgentDocumentKey';
import { useQuery } from '@tanstack/react-query';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { isTerminalPhase, type AgentTimeline } from '../domain/agentTimeline';
import { agentQueryKeys } from './queryKeys';

/** Server eligibility survives a remount; replayed undo events hide stale query results immediately. */
export function useAgentUndoableTurns(
  sessionId: string | null,
  timeline: AgentTimeline,
): ReadonlySet<string> {
  const documentKey = useAgentDocumentKey();
  const service = useAgentSessionService();
  const undone = timeline.turns.filter((turn) => turn.undone !== null);
  const lastUndoSeq = undone.reduce(
    (latest, turn) => Math.max(latest, turn.undone?.seq ?? 0),
    0,
  );
  const terminalTurnIds = timeline.turns
    .filter((turn) => isTerminalPhase(turn.phase))
    .map((turn) => turn.turnId)
    .join(':');
  const query = useQuery({
    queryKey: [
      ...agentQueryKeys.undoableTurns(sessionId ?? ''),
      documentKey,
      terminalTurnIds,
      lastUndoSeq,
    ],
    queryFn: () => service.listUndoableTurns(sessionId!),
    enabled: sessionId !== null,
  });
  const consumed = new Set(undone.map((turn) => turn.turnId));
  return new Set((query.data ?? []).filter((turnId) => !consumed.has(turnId)));
}
