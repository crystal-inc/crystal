import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

/**
 * Domain hook over the AI agent store. Components use this instead of importing
 * the store directly. Exposes whether the agent is available (a handle was
 * captured at bootstrap), the live run status + events, and start/stop/clear.
 */
export function useAiAgent() {
  const status = useAiAgentStore((s) => s.status);
  const replaying = useAiAgentStore((s) => s.replaying);
  const events = useAiAgentStore((s) => s.events);
  const currentStatus = useAiAgentStore((s) => s.currentStatus);
  const available = useAiAgentStore((s) => s.runAgentFn !== null);
  const start = useAiAgentStore((s) => s.start);
  const stop = useAiAgentStore((s) => s.stop);
  const clear = useAiAgentStore((s) => s.clear);
  // `generating` is true for either source of activity — an agent run OR a saved
  // sample replay — so the generation indicator covers both.
  const generating = status === 'running' || replaying;
  return { status, generating, events, currentStatus, available, start, stop, clear };
}

/**
 * Whether AI mode is active — the single source of truth for "the user is
 * talking to the AI". Drives AI-only chrome (e.g. the per-frame AI button).
 */
export function useAiMode(): boolean {
  return useAiAgentStore((s) => s.aiMode);
}
