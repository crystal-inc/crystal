import type {
  AgentNode,
  AgentTranscriptItem,
} from '@repo/api-contracts';

export interface AgentRunNodeProjection extends AgentNode {
  readonly transcript: readonly AgentTranscriptItem[];
  readonly transcriptTurnIdByItemId: Readonly<Record<string, string>>;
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
