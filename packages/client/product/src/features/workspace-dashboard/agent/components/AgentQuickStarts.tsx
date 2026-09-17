import { AGENT_SUGGESTIONS } from '../agentSuggestions';

interface AgentQuickStartsProps {
  onSelect(prompt: string): void;
  disabled?: boolean;
}

export function AgentQuickStarts({
  onSelect,
  disabled,
}: AgentQuickStartsProps) {
  return (
    <div className='w-full'>
      <p
        id='agent-examples-label'
        className='mb-2 text-section-label font-normal text-foreground-muted'
      >
        Quick starts
      </p>
      <div
        role='group'
        className='grid w-full grid-cols-3 gap-2'
        aria-labelledby='agent-examples-label'
      >
        {AGENT_SUGGESTIONS.map((suggestion) => {
          const Icon = suggestion.icon;
          return (
            <button
              key={suggestion.title}
              type='button'
              disabled={disabled}
              onClick={() => onSelect(suggestion.prompt)}
              className='min-h-32 rounded-xl bg-app-surface p-4 text-left text-section-label leading-relaxed text-foreground-secondary ring-1 ring-foreground/[0.06] transition-colors hover:bg-app-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
            >
              <Icon
                aria-hidden='true'
                size={17}
                className='mb-8 text-foreground-muted'
              />
              <span className='block font-medium text-foreground'>
                {suggestion.title}
              </span>
              <span className='mt-1 block text-label text-foreground-muted'>
                {suggestion.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
