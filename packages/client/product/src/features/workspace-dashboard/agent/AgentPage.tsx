import { useState } from 'react';
import { AgentComposer } from './agent-composer';
import { AgentComposerActions } from './components/AgentComposerActions';
import { AgentQuickStarts } from './components/AgentQuickStarts';
import { useAgentWorkspaceLaunch } from './useAgentWorkspaceLaunch';

export function AgentPage() {
  const [prompt, setPrompt] = useState('');
  const launch = useAgentWorkspaceLaunch();
  return (
    <section aria-label='Agent' className='flex h-full min-h-0 w-full flex-col'>
      <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
        <section
          aria-label='Start a chat'
          className='mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-6 px-6 py-6'
        >
          <div className='w-full'>
            <h2 className='text-title font-medium text-foreground'>
              What would you like to design?
            </h2>
            <p className='mt-2 text-label text-foreground-secondary'>
              Start in a new draft workspace. Review the proposed design before
              applying changes.
            </p>
          </div>
          <AgentComposer.Root>
            <AgentComposer.Surface>
              <label htmlFor='agent-prompt' className='sr-only'>
                Ask Crystal
              </label>
              <AgentComposer.Input
                id='agent-prompt'
                aria-label='Ask Crystal'
                value={prompt}
                disabled={launch.pending}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder='Ask Crystal…'
                rows={3}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void launch.submit(prompt);
                  }
                }}
              />
              <AgentComposerActions
                pending={launch.pending}
                disabled={!prompt.trim() || !launch.available}
                onSubmit={() => void launch.submit(prompt)}
              />
            </AgentComposer.Surface>
            {launch.pending ? (
              <p role='status' className='text-label text-foreground-secondary'>
                Opening your draft workspace…
              </p>
            ) : null}
            {launch.error ? (
              <p role='alert' className='text-label text-foreground-secondary'>
                {launch.error}
              </p>
            ) : null}
            {!launch.available ? (
              <p role='alert' className='text-label text-foreground-secondary'>
                AI is unavailable in this app.
              </p>
            ) : null}
          </AgentComposer.Root>
          <AgentQuickStarts onSelect={setPrompt} disabled={launch.pending} />
        </section>
      </div>
    </section>
  );
}
