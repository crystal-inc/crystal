import type {
  AgentNode,
  AgentRunEvent,
  AgentTranscriptItem,
  OpenAgentRunInput,
} from '@repo/api-contracts';
import { AgentRunEventSchema } from '@repo/api-contracts';
import type { z } from 'zod';
import { apiClient } from '@/shared/api/client';

export interface AgentRunTransport {
  openRun(
    input: OpenAgentRunInput,
    signal: AbortSignal,
  ): Promise<AsyncIterable<unknown>>;
}

export interface AgentRunNodeProjection extends AgentNode {
  readonly transcript: readonly AgentTranscriptItem[];
}

export interface AgentRunProjection {
  readonly runId: string;
  readonly rootNodeId: string;
  readonly nodes: Readonly<Record<string, AgentRunNodeProjection>>;
  readonly diagnostics: readonly Readonly<{
    level: 'info' | 'warning' | 'error';
    code: string;
    message: string;
  }>[];
}

export type LiveAgentRunState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'running'; projection: AgentRunProjection | null }>
  | Readonly<{
      kind: 'terminal';
      outcome: 'completed' | 'failed' | 'interrupted';
      projection: AgentRunProjection;
    }>
  | Readonly<{ kind: 'failed'; projection: AgentRunProjection | null }>;

export interface LiveAgentRun {
  getState(): LiveAgentRunState;
  subscribe(listener: () => void): () => void;
  start(prompt: string, model: string): boolean;
  reset(): void;
  dispose(): void;
}

export interface CreateLiveAgentRunInput {
  readonly transport?: AgentRunTransport;
}

const IDLE = Object.freeze({ kind: 'idle' as const });

function projectionFrom(state: LiveAgentRunState): AgentRunProjection | null {
  return state.kind === 'idle' ? null : state.projection;
}

function upsertItem(
  transcript: readonly AgentTranscriptItem[],
  item: AgentTranscriptItem,
): readonly AgentTranscriptItem[] {
  const index = transcript.findIndex((current) => current.id === item.id);
  if (index === -1) return [...transcript, item];
  return transcript.map((current, currentIndex) =>
    currentIndex === index ? item : current,
  );
}

function reduceProjection(
  projection: AgentRunProjection | null,
  event: AgentRunEvent,
): AgentRunProjection | null {
  if (event.kind === 'run.opened') {
    return {
      runId: event.runId,
      rootNodeId: event.rootNodeId,
      nodes: {},
      diagnostics: [],
    };
  }
  if (projection === null || event.runId !== projection.runId) return projection;
  switch (event.kind) {
    case 'agent.discovered':
      return {
        ...projection,
        nodes: {
          ...projection.nodes,
          [event.node.id]: {
            ...event.node,
            transcript: projection.nodes[event.node.id]?.transcript ?? [],
          },
        },
      };
    case 'node.status.changed': {
      const node = projection.nodes[event.nodeId];
      if (!node) return projection;
      return {
        ...projection,
        nodes: {
          ...projection.nodes,
          [event.nodeId]: { ...node, status: event.status },
        },
      };
    }
    case 'transcript.upserted': {
      const node = projection.nodes[event.nodeId];
      if (!node) return projection;
      return {
        ...projection,
        nodes: {
          ...projection.nodes,
          [event.nodeId]: {
            ...node,
            transcript: upsertItem(node.transcript, event.item),
          },
        },
      };
    }
    case 'diagnostic':
      return {
        ...projection,
        diagnostics: [
          ...projection.diagnostics,
          { level: event.level, code: event.code, message: event.message },
        ],
      };
    case 'turn.terminal':
    case 'run.terminal':
      return projection;
  }
}

function unknownEventKind(error: z.ZodError): boolean {
  return error.issues[0]?.code === 'invalid_union_discriminator';
}

function rpcTransport(): AgentRunTransport {
  return {
    openRun: (input, signal) => apiClient.ai.openRun(input, { signal }),
  };
}

export function createLiveAgentRun(
  input: CreateLiveAgentRunInput,
): LiveAgentRun {
  const transport = input.transport ?? rpcTransport();
  const listeners = new Set<() => void>();
  let state: LiveAgentRunState = IDLE;
  let activeController: AbortController | null = null;

  const setState = (next: LiveAgentRunState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const reset = (): void => {
    activeController?.abort();
    activeController = null;
    setState(IDLE);
  };

  const consume = async (
    request: OpenAgentRunInput,
    controller: AbortController,
  ): Promise<void> => {
    try {
      const stream = await transport.openRun(request, controller.signal);
      for await (const value of stream) {
        if (controller.signal.aborted) return;
        const parsed = AgentRunEventSchema.safeParse(value);
        if (!parsed.success) {
          if (unknownEventKind(parsed.error)) continue;
          setState({ kind: 'failed', projection: projectionFrom(state) });
          return;
        }
        const projection = reduceProjection(projectionFrom(state), parsed.data);
        if (parsed.data.kind === 'run.terminal') {
          if (projection === null) {
            setState({ kind: 'failed', projection: null });
          } else {
            setState({
              kind: 'terminal',
              outcome: parsed.data.outcome,
              projection,
            });
          }
          return;
        } else {
          setState({ kind: 'running', projection });
        }
      }
      if (!controller.signal.aborted && state.kind === 'running') {
        setState({ kind: 'failed', projection: projectionFrom(state) });
      }
    } catch {
      if (!controller.signal.aborted) {
        setState({ kind: 'failed', projection: projectionFrom(state) });
      }
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start(prompt, model) {
      if (state.kind !== 'idle') return false;
      const controller = new AbortController();
      setState({ kind: 'running', projection: null });
      void consume(
        {
          model,
          prompt,
        },
        controller,
      );
      activeController = controller;
      return true;
    },
    reset,
    dispose: reset,
  };
}
