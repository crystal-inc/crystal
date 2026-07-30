import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  ArrowUp,
  Attachment,
  Braces,
  ChevronDown,
  Folder,
  Plus,
  ShieldOff,
} from '@repo/ui-kit/icons';
import { useCurrentTeam } from '@/features/workspace-catalog';
import { AgentComposer } from './AgentComposer';
import { AgentProjectOptions } from './AgentProjectOptions';
import {
  AGENT_MODEL_LABEL,
  AGENT_SOURCES,
  AGENT_SUGGESTIONS,
} from './agentFixtures';

export function AgentPage() {
  const [prompt, setPrompt] = useState('');
  const [destination, setDestination] = useState('drafts');
  const [source, setSource] = useState('all-sources');
  const currentTeam = useCurrentTeam();

  return (
    <section
      aria-label='Agent'
      className='flex h-full min-h-0 w-full flex-col'
    >
      <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
        <section
          aria-label='Start a chat'
          className='mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-6 px-6 py-6'
        >
          <AgentComposer.Root>
            <AgentComposer.ContextBar>
              <label className='flex min-w-0 items-center gap-1.5'>
                <span className='sr-only'>Destination</span>
                <Folder
                  aria-hidden='true'
                  size={14}
                  className='text-foreground-muted'
                />
                <AgentComposer.ContextSelect
                  aria-label='Destination'
                  value={destination}
                  onChange={(event) => setDestination(event.target.value)}
                >
                  <option value='drafts'>Drafts</option>
                  {currentTeam.data ? (
                    <AgentProjectOptions teamId={currentTeam.data.id} />
                  ) : (
                    <option disabled>Projects unavailable</option>
                  )}
                </AgentComposer.ContextSelect>
                <ChevronDown aria-hidden='true' size={13} />
              </label>
              <span aria-hidden='true' className='h-5 w-px bg-foreground/10' />
              <label className='flex min-w-0 items-center gap-1.5'>
                <span className='sr-only'>Sources</span>
                <Braces
                  aria-hidden='true'
                  size={14}
                  className='text-foreground-muted'
                />
                <AgentComposer.ContextSelect
                  aria-label='Sources'
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                >
                  {AGENT_SOURCES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </AgentComposer.ContextSelect>
                <ChevronDown aria-hidden='true' size={13} />
              </label>
            </AgentComposer.ContextBar>

            <label htmlFor='agent-prompt' className='sr-only'>
              Ask Glaze
            </label>
            <AgentComposer.Input
              id='agent-prompt'
              aria-label='Ask Glaze'
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder='Ask Glaze…'
              rows={3}
            />

            <AgentComposer.Actions>
              <div className='flex items-center gap-1'>
                <Button
                  aria-label='Add context'
                  icon={<Plus aria-hidden='true' size={16} />}
                  variant='ghost'
                  className='size-8 p-0'
                />
                <Button
                  icon={<ShieldOff aria-hidden='true' size={15} />}
                  variant='ghost'
                  className='text-foreground-muted'
                >
                  Auto-approve
                </Button>
              </div>
              <div className='flex items-center gap-1'>
                <Button variant='ghost' className='gap-1 text-foreground'>
                  {AGENT_MODEL_LABEL}
                  <ChevronDown aria-hidden='true' size={13} />
                </Button>
                <Button
                  aria-label='Attach file'
                  icon={<Attachment aria-hidden='true' size={16} />}
                  variant='ghost'
                  className='size-8 p-0'
                />
                <Button
                  aria-label='Submit prompt'
                  disabled
                  icon={<ArrowUp aria-hidden='true' size={16} strokeWidth={2} />}
                  variant='primary'
                  className='size-8 rounded-xl p-0'
                />
              </div>
            </AgentComposer.Actions>
          </AgentComposer.Root>

          <div className='w-full'>
            <p
              id='agent-examples-label'
              className='mb-2 text-section-label font-normal text-foreground-muted'
            >
              Get started with some examples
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
                    onClick={() => setPrompt(suggestion.prompt)}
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
        </section>
      </div>
    </section>
  );
}
