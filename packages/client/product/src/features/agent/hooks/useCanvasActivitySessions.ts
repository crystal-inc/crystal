import { useCallback, useMemo, useState } from 'react';

export interface CanvasActivitySession {
  readonly id: string;
  readonly running: boolean;
}

/** Session discovery is query-owned; mounted activity stays until its runtime drains. */
export function useCanvasActivitySessions(sessions: readonly CanvasActivitySession[], selectedSessionId: string | null) {
  // Canonical runtime-presence state, bounded by the sessions whose owners still
  // contain activity. A stopped query row never retracts its pending commit/pulse.
  const [active, setActive] = useState<ReadonlySet<string>>(() => new Set());
  const onActivityChange = useCallback((sessionId: string, hasActivity: boolean) => {
    setActive((previous) => {
      if (previous.has(sessionId) === hasActivity) return previous;
      const next = new Set(previous);
      if (hasActivity) next.add(sessionId); else next.delete(sessionId);
      return next;
    });
  }, []);
  const sessionIds = useMemo(() => [...new Set([
    ...sessions.filter((session) => session.running).map((session) => session.id),
    ...(selectedSessionId === null ? [] : [selectedSessionId]),
    ...active,
  ])], [sessions, selectedSessionId, active]);
  return { sessionIds, onActivityChange };
}
