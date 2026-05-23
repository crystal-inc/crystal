import { create } from 'zustand';
import type { InstallHandle, AgentEvent } from '@repo/ai';

type RunAgentFn = InstallHandle['runAgent'];

export type AgentStatus = 'idle' | 'running' | 'done' | 'error';

interface AiAgentState {
  /** The `runAgent` from the installed AI handle; null when AI isn't available. */
  runAgentFn: RunAgentFn | null;
  status: AgentStatus;
  events: AgentEvent[];
  prompt: string;
  controller: AbortController | null;

  setRunAgent: (fn: RunAgentFn | null) => void;
  start: (prompt: string) => Promise<void>;
  stop: () => void;
  clear: () => void;
}

/**
 * Session-local agent run state. The AI install handle's `runAgent` is captured
 * at workspace bootstrap; `start` consumes the AgentEvent stream into `events`
 * so both the chat input and the response panel render off one source.
 */
export const useAiAgentStore = create<AiAgentState>((set, get) => ({
  runAgentFn: null,
  status: 'idle',
  events: [],
  prompt: '',
  controller: null,

  setRunAgent: (fn) => set({ runAgentFn: fn }),

  start: async (prompt) => {
    const { runAgentFn, status } = get();
    if (!runAgentFn || status === 'running' || prompt.trim().length === 0) return;

    const controller = new AbortController();
    set({ status: 'running', events: [], prompt, controller });
    try {
      for await (const event of runAgentFn({ prompt, signal: controller.signal })) {
        set((s) => ({ events: [...s.events, event] }));
      }
      set((s) => ({ status: s.events.some((e) => e.type === 'error') ? 'error' : 'done', controller: null }));
    } catch (err) {
      set((s) => ({
        status: 'error',
        events: [...s.events, { type: 'error', message: err instanceof Error ? err.message : String(err) }],
        controller: null,
      }));
    }
  },

  stop: () => {
    get().controller?.abort();
    set({ controller: null });
  },

  clear: () => set({ status: 'idle', events: [], prompt: '' }),
}));
