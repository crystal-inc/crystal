import { create } from 'zustand';
import type { Contract } from '@repo/code-link/contract';
import type { AgentTask } from '@repo/code-link/sync';
import type { Instrumented } from '@repo/code-link/channel';
import type { Match } from '@repo/code-link/connect';
import type { SourceDesign } from '../application/openInDesign';
import type { ProjectChanges } from '../application/projectChanges';

export type CodeLinkPhase = 'idle' | 'running' | 'linked' | 'failed';
export type CodeLinkWork =
  | 'checking'
  | 'applying'
  | 'following'
  | 'asking'
  | 'connecting'
  | 'making-live'
  | null;

export interface CodeLinkState {
  readonly phase: CodeLinkPhase;
  /** what is happening now, in words */
  readonly step: string | null;
  readonly error: string | null;
  readonly design: SourceDesign | null;
  /** the contract this session last agreed with the project */
  readonly contract: Contract | null;
  /** the last comparison of the canvas with the code */
  readonly changes: ProjectChanges | null;
  /** design changes no constant expresses: work for an agent */
  readonly agentTasks: readonly AgentTask[];
  readonly work: CodeLinkWork;
  /** the project's running copy on the live channel, which a live tab follows */
  readonly live: { readonly url: string; readonly inst: Instrumented } | null;
  /** design first: what the project does not show yet of the page it connects to, and the brief to build it */
  readonly missing: {
    readonly pageId: string;
    readonly match: Match;
    readonly brief: string;
  } | null;
}

export const IDLE_LINK: CodeLinkState = {
  phase: 'idle',
  step: null,
  error: null,
  design: null,
  contract: null,
  changes: null,
  agentTasks: [],
  work: null,
  live: null,
  missing: null,
};

/**
 * Code link per project of this session: whether it is open in the design,
 * the contract it keeps and how the canvas and the code compare. Keyed by
 * `workspaceId/projectId`.
 */
export const useCodeLinkStore = create<{
  links: Readonly<Record<string, CodeLinkState>>;
  update(key: string, patch: Partial<CodeLinkState>): void;
}>((set) => ({
  links: {},
  update: (key, patch) =>
    set((s) => ({
      links: {
        ...s.links,
        [key]: { ...(s.links[key] ?? IDLE_LINK), ...patch },
      },
    })),
}));
