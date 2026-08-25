import type {
  AgentNode,
  AgentTranscriptItem,
  OpenAgentRunInput,
  StopAgentNodeInput,
} from '@repo/api-contracts';
import { AgentRunEventSchema } from '@repo/api-contracts';
import type { z } from 'zod';
import { apiClient } from '@/shared/api/client';
import { resolveOrpcErrorMessage } from '@/shared/api/orpcError';
import {
  createAgentRunProjector,
  isAgentNodeTerminal,
} from './agentRunProjection';

export interface AgentRunTransport {
  openRun(
    input: OpenAgentRunInput,
    signal: AbortSignal,
  ): Promise<AsyncIterable<unknown>>;
  stopNode?(input: StopAgentNodeInput): Promise<boolean>;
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
  | Readonly<{
      kind: 'failed';
      projection: AgentRunProjection | null;
      message: string;
    }>;

export interface LiveAgentRun {
  getState(): LiveAgentRunState;
  subscribe(listener: () => void): () => void;
  start(prompt: string, model: string): boolean;
  stop(nodeId: string): Promise<boolean>;
  reset(): void;
  dispose(): void;
}

export interface CreateLiveAgentRunInput {
  readonly transport?: AgentRunTransport;
}

const IDLE = Object.freeze({ kind: 'idle' as const });
const AGENT_RUN_FAILED = 'Agent run failed. Try again.';
const AGENT_RUN_FAILURE_MESSAGES = Object.freeze({
  AGENT_EXECUTABLE_MISSING: 'Install the selected provider CLI, then retry.',
  AGENT_PROCESS_STARTUP_FAILED:
    'Check the selected provider CLI installation, then retry.',
  AGENT_MODEL_UNAVAILABLE:
    'Choose another model or update the selected provider CLI, then retry.',
  AGENT_HANDSHAKE_FAILED:
    'Update the selected provider CLI to a supported version, then retry.',
  AGENT_PROTOCOL_INVALID:
    'Update the selected provider CLI to a supported version, then retry.',
  AGENT_OPERATION_UNSUPPORTED:
    'Update the selected provider CLI or choose a model that supports native subagents.',
  AGENT_PROVIDER_NOT_AUTHENTICATED:
    'Sign in with the selected provider CLI, then retry.',
} as const);

function projectionFrom(state: LiveAgentRunState): AgentRunProjection | null {
  return state.kind === 'idle' ? null : state.projection;
}

function unknownEventKind(error: z.ZodError): boolean {
  return error.issues[0]?.code === 'invalid_union_discriminator';
}

function rpcTransport(): AgentRunTransport {
  return {
    openRun: (input, signal) => apiClient.ai.openRun(input, { signal }),
    stopNode: (input) => apiClient.ai.stopNode(input),
  };
}

function agentRunFailureMessage(error: unknown): string {
  return resolveOrpcErrorMessage(
    error,
    AGENT_RUN_FAILURE_MESSAGES,
    AGENT_RUN_FAILED,
  );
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
    const projector = createAgentRunProjector();
    let settledOutcome: 'completed' | 'failed' | 'interrupted' | null = null;
    try {
      const stream = await transport.openRun(request, controller.signal);
      for await (const value of stream) {
        if (controller.signal.aborted) return;
        const parsed = AgentRunEventSchema.safeParse(value);
        if (!parsed.success) {
          if (unknownEventKind(parsed.error)) continue;
          setState({
            kind: 'failed',
            projection: projectionFrom(state),
            message: 'Update Crystal or the selected provider CLI, then retry.',
          });
          return;
        }
        const projection = projector.apply(parsed.data);
        if (parsed.data.kind === 'run.terminal') {
          settledOutcome = parsed.data.outcome;
        }
        if (
          settledOutcome !== null &&
          projection !== null &&
          projector.isRecursivelyTerminal()
        ) {
          setState({ kind: 'terminal', outcome: settledOutcome, projection });
          return;
        }
        setState({ kind: 'running', projection });
      }
      if (!controller.signal.aborted && state.kind === 'running') {
        setState({
          kind: 'failed',
          projection: projectionFrom(state),
          message: 'Agent run ended before completion. Try again.',
        });
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
        setState({
          kind: 'failed',
          projection: projectionFrom(state),
          message: agentRunFailureMessage(error),
        });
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
    async stop(nodeId) {
      if (state.kind !== 'running' || state.projection === null) return false;
      const node = state.projection.nodes[nodeId];
      if (
        node === undefined ||
        isAgentNodeTerminal(node.status) ||
        !node.capabilities.targetedStop ||
        transport.stopNode === undefined
      ) {
        return false;
      }
      try {
        return await transport.stopNode({
          runId: state.projection.runId,
          nodeId,
        });
      } catch {
        return false;
      }
    },
    reset,
    dispose: reset,
  };
}
