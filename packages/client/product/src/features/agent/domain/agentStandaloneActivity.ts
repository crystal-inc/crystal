import type { ActivityLabels } from '@/features/ai-agent/domain/activityLabels';

/** Timeline activities own a row and seal the preceding tool group. */
export const AGENT_STANDALONE_ACTIVITIES = {
  compaction: {
    running: 'Compacting conversation…',
    completed: 'Compacted conversation',
    interrupted: 'Compaction stopped',
  },
} satisfies Record<string, ActivityLabels>;

export interface AgentStandaloneActivity {
  readonly kind: 'activity';
  readonly name: keyof typeof AGENT_STANDALONE_ACTIVITIES;
  readonly seq: number;
  readonly status: 'running' | 'completed' | 'interrupted';
}
