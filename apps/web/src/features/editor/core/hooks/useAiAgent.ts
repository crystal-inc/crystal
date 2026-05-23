import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

/**
 * Domain hook over the AI agent store. Components use this instead of importing
 * the store directly. Exposes whether the agent is available (a handle was
 * captured at bootstrap), the live run status + events, and start/stop/clear.
 */
export function useAiAgent() {
  const status = useAiAgentStore((s) => s.status);
  const events = useAiAgentStore((s) => s.events);
  const available = useAiAgentStore((s) => s.runAgentFn !== null);
  const start = useAiAgentStore((s) => s.start);
  const stop = useAiAgentStore((s) => s.stop);
  const clear = useAiAgentStore((s) => s.clear);
  return { status, events, available, start, stop, clear };
}
