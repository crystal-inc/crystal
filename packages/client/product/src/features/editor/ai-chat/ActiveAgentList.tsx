import type { AgentRunNodeProjection } from '@/features/ai-agent/agentRunState';

export interface ActiveAgentListProps {
  readonly agents: readonly AgentRunNodeProjection[];
  onOpenNode(nodeId: string): void;
}

export function ActiveAgentList({
  agents,
  onOpenNode,
}: ActiveAgentListProps) {
  if (agents.length === 0) return null;
  return (
    <ul
      aria-label='Active agents'
      className='mt-2 flex flex-wrap gap-1.5'
    >
      {agents.map((child) => (
        <li key={child.id}>
          <button
            type='button'
            className='rounded-md bg-app-control-hover px-2 py-1 text-label text-foreground-secondary'
            aria-label={`Open active agent ${child.label}`}
            onClick={() => onOpenNode(child.id)}
          >
            {child.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
