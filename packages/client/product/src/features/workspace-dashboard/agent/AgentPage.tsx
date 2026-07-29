import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { ArrowUp } from '@repo/ui-kit/icons';
import { WorkspacePageHeader } from '../shell/WorkspacePageHeader';

const EXAMPLE_PROMPTS = [
  'Design a personal finance dashboard',
  'Create a landing page for a creative studio',
  'Sketch a mobile travel planner',
] as const;

export function AgentPage() {
  const [prompt, setPrompt] = useState('');

  return (
    <section
      aria-labelledby='agent-page-title'
      className='flex h-full min-h-0 w-full flex-col'
    >
      <WorkspacePageHeader>
        <h1
          id='agent-page-title'
          className='font-display text-display font-medium leading-tight text-foreground'
        >
          Agent
        </h1>
      </WorkspacePageHeader>

      <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
        <section
          aria-labelledby='agent-prompt-title'
          className='mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-6 px-6 py-6'
        >
          <h2
            id='agent-prompt-title'
            className='font-display text-display font-medium leading-tight text-foreground'
          >
            What can I design for you?
          </h2>

          <div className='w-full rounded-2xl bg-app-surface p-3 [box-shadow:var(--app-surface-shadow)] focus-within:ring-2 focus-within:ring-primary/30'>
            <label htmlFor='agent-prompt' className='sr-only'>
              Describe what you want to design
            </label>
            <textarea
              id='agent-prompt'
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder='Describe what you want to make…'
              rows={3}
              className='block w-full resize-none bg-transparent px-1 text-title leading-relaxed text-foreground outline-none placeholder:text-foreground-muted'
            />
            <div className='flex justify-end pt-2'>
              <Button
                aria-label='Submit prompt'
                disabled
                icon={<ArrowUp aria-hidden='true' size={16} strokeWidth={2} />}
                variant='primary'
                className='size-8 rounded-xl p-0'
              />
            </div>
          </div>

          <div
            role='group'
            className='grid w-full grid-cols-3 gap-2'
            aria-label='Example prompts'
          >
            {EXAMPLE_PROMPTS.map((example) => (
              <button
                key={example}
                type='button'
                onClick={() => setPrompt(example)}
                className='min-h-20 rounded-xl bg-app-control p-3 text-left text-section-label leading-relaxed text-foreground-secondary transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
              >
                {example}
              </button>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
