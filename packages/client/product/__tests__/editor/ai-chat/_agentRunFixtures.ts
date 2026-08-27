import { vi } from 'vitest';
import type { AgentTranscriptItem } from '@repo/api-contracts';
import type {
  AgentRunNodeProjection,
  AgentRunProjection,
} from '@/features/ai-agent/agentRunState';

export function agentNode({
  id,
  parentId,
  label,
  status = 'running',
  transcript = [],
  directInput = false,
  targetedStop = parentId !== null,
  transcriptTurnIdByItemId = {},
}: Readonly<{
  id: string;
  parentId: string | null;
  label: string;
  status?: AgentRunNodeProjection['status'];
  transcript?: readonly AgentTranscriptItem[];
  directInput?: boolean;
  targetedStop?: boolean;
  transcriptTurnIdByItemId?: Readonly<Record<string, string>>;
}>): AgentRunNodeProjection {
  return {
    id,
    parentId,
    label,
    status,
    capabilities: { directInput, targetedStop },
    transcript,
    transcriptTurnIdByItemId,
  };
}

function projection(
  rootNodeId: string,
  nodes: AgentRunProjection['nodes'],
): AgentRunProjection {
  return {
    runId: `run-${rootNodeId}`,
    rootNodeId,
    diagnostics: [],
    nodes,
  };
}

export function runningAgentRun(
  rootNodeId: string,
  nodes: AgentRunProjection['nodes'],
  controls: Readonly<{
    reset?: ReturnType<typeof vi.fn>;
    stop?: ReturnType<typeof vi.fn>;
  }> = {},
) {
  return {
    state: {
      kind: 'running' as const,
      projection: projection(rootNodeId, nodes),
    },
    reset: controls.reset ?? vi.fn(),
    stop: controls.stop ?? vi.fn(),
  };
}

export function terminalAgentRun(
  rootNodeId: string,
  nodes: AgentRunProjection['nodes'],
  controls: Readonly<{
    reset?: ReturnType<typeof vi.fn>;
    stop?: ReturnType<typeof vi.fn>;
  }> = {},
) {
  return {
    state: {
      kind: 'terminal' as const,
      outcome: 'completed' as const,
      projection: projection(rootNodeId, nodes),
    },
    reset: controls.reset ?? vi.fn(),
    stop: controls.stop ?? vi.fn(),
  };
}

export function transcriptItemIds(transcript: HTMLElement): string[] {
  return Array.from(
    transcript.querySelectorAll<HTMLElement>('[data-transcript-item-id]'),
    (item) => item.dataset.transcriptItemId,
  ).filter((id): id is string => id !== undefined);
}
