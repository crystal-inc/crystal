import { Bookshelf, ChevronDown, Folder } from '@repo/ui-kit/icons';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { AgentComposer } from '../agent-composer';
import { AgentProjectOptions } from '../AgentProjectOptions';
import { AGENT_DEFAULT_PROJECT, AGENT_SOURCES } from '../agentFixtures';

interface AgentScopeBarProps {
  destination: string;
  source: string;
  onDestinationChange(destination: string): void;
  onSourceChange(source: string): void;
}

export function AgentScopeBar({
  destination,
  source,
  onDestinationChange,
  onSourceChange,
}: AgentScopeBarProps) {
  const currentTeam = useCurrentTeam();

  return (
    <AgentComposer.ContextBar>
      <span className='shrink-0'>Scope</span>
      <label className='flex min-w-0 items-center gap-1.5'>
        <span className='sr-only'>Destination</span>
        <Folder
          aria-hidden='true'
          size={14}
          className='shrink-0 text-app-label-muted'
        />
        <span className='flex min-w-0 items-center gap-0.5'>
          <AgentComposer.ContextSelect
            aria-label='Destination'
            value={destination}
            onChange={(event) => onDestinationChange(event.target.value)}
          >
            <option value={AGENT_DEFAULT_PROJECT.value}>
              {AGENT_DEFAULT_PROJECT.label}
            </option>
            <option value='drafts'>Drafts</option>
            {currentTeam.data ? (
              <AgentProjectOptions
                teamId={currentTeam.data.id}
                excludeProjectId={AGENT_DEFAULT_PROJECT.value}
              />
            ) : (
              <option disabled>Projects unavailable</option>
            )}
          </AgentComposer.ContextSelect>
          <ChevronDown
            aria-hidden='true'
            size={13}
            className='shrink-0 text-app-label-muted'
          />
        </span>
      </label>
      <label className='flex min-w-0 items-center gap-1.5'>
        <span className='sr-only'>Sources</span>
        <Bookshelf
          aria-hidden='true'
          size={14}
          className='shrink-0 text-app-label-muted'
        />
        <span className='flex min-w-0 items-center gap-0.5'>
          <AgentComposer.ContextSelect
            aria-label='Sources'
            value={source}
            onChange={(event) => onSourceChange(event.target.value)}
          >
            {AGENT_SOURCES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </AgentComposer.ContextSelect>
          <ChevronDown
            aria-hidden='true'
            size={13}
            className='shrink-0 text-app-label-muted'
          />
        </span>
      </label>
    </AgentComposer.ContextBar>
  );
}
