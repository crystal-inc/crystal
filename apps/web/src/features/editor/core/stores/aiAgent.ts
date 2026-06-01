import { create } from 'zustand';
import type { InstallHandle, AgentEvent } from '@repo/ai';

type RunAgentFn = InstallHandle['runAgent'];

export type AgentStatus = 'idle' | 'running' | 'done' | 'error';

/** Raw payload of an `inspiration-set` AgentEvent, stashed for the UI layer. */
export interface InspirationSet {
  mainFrameId: string;
}

interface AiAgentState {
  /**
   * AI mode — single source of truth for "the user is talking to the AI".
   * When on, the canvas selection highlight turns pink (see
   * `stateProvider.getTheme`) and the agent reads the live selection as context.
   * Lives here (not in component-local state) so non-React consumers like the
   * renderer's state provider can read it.
   */
  aiMode: boolean;
  /** The `runAgent` from the installed AI handle; null when AI isn't available. */
  runAgentFn: RunAgentFn | null;
  status: AgentStatus;
  /**
   * True while a saved sample is being replayed. Replay isn't an agent run, but
   * it should surface the SAME generation indicator, so the top-bar gate reads
   * `status === 'running' || replaying` (via `useAiAgent().generating`).
   */
  replaying: boolean;
  events: AgentEvent[];
  prompt: string;
  controller: AbortController | null;
  /**
   * The most recent `inspiration-set` event payload. The drain site stashes the
   * raw set here; the UI layer's `useInspirationRun` opens the session with the
   * main frame id, then marks it consumed. `null` once consumed (or never
   * emitted).
   */
  lastInspirationSet: InspirationSet | null;

  setAiMode: (on: boolean) => void;
  toggleAiMode: () => void;
  /** Toggle the replay-in-progress flag (drives the generation indicator). */
  setReplaying: (on: boolean) => void;
  setRunAgent: (fn: RunAgentFn | null) => void;
  start: (prompt: string) => Promise<void>;
  stop: () => void;
  clear: () => void;
  /** Mark the stashed inspiration set consumed so it opens the session once. */
  consumeInspirationSet: () => void;
}

/**
 * Session-local agent run state. The AI install handle's `runAgent` is captured
 * at workspace bootstrap; `start` consumes the AgentEvent stream into `events`
 * so both the chat input and the response panel render off one source.
 */
export const useAiAgentStore = create<AiAgentState>((set, get) => ({
  aiMode: false,
  runAgentFn: null,
  status: 'idle',
  replaying: false,
  events: [],
  prompt: '',
  controller: null,
  lastInspirationSet: null,

  setAiMode: (on) => set({ aiMode: on }),
  toggleAiMode: () => set((s) => ({ aiMode: !s.aiMode })),

  setReplaying: (on) => set({ replaying: on }),

  setRunAgent: (fn) => set({ runAgentFn: fn }),

  start: async (prompt) => {
    const { runAgentFn, status } = get();
    if (!runAgentFn || status === 'running' || prompt.trim().length === 0) return;

    const controller = new AbortController();
    set({ status: 'running', events: [], prompt, controller, lastInspirationSet: null });
    try {
      for await (const event of runAgentFn({ prompt, signal: controller.signal })) {
        set((s) => ({
          events: [...s.events, event],
          lastInspirationSet:
            event.type === 'inspiration-set'
              ? { mainFrameId: event.mainFrameId }
              : s.lastInspirationSet,
        }));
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

  clear: () => set({ status: 'idle', events: [], prompt: '', lastInspirationSet: null }),

  consumeInspirationSet: () => set({ lastInspirationSet: null }),
}));
