import { useState } from 'react';
import { AgentComposer } from './agent-composer';
import { AgentComposerActions } from './components/AgentComposerActions';
import { AgentQuickStarts } from './components/AgentQuickStarts';
import { AgentScopeBar } from './components/AgentScopeBar';
import { AGENT_DEFAULT_PROJECT } from './agentFixtures';

export function AgentPage() {
  const [prompt, setPrompt] = useState('');
  const [destination, setDestination] = useState<string>(
    AGENT_DEFAULT_PROJECT.value,
  );
  const [source, setSource] = useState('all-sources');

  return (
    <section aria-label='Agent' className='flex h-full min-h-0 w-full flex-col'>
      <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
        <section
          aria-label='Start a chat'
          className='mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-6 px-6 py-6'
        >
          <AgentComposer.Root>
            <AgentScopeBar
              destination={destination}
              source={source}
              onDestinationChange={setDestination}
              onSourceChange={setSource}
            />

            <AgentComposer.Surface>
              <label htmlFor='agent-prompt' className='sr-only'>
                Ask Crystal
              </label>
              <AgentComposer.Input
                id='agent-prompt'
                aria-label='Ask Crystal'
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder='Ask Crystal…'
                rows={2}
              />
              <AgentComposerActions />
            </AgentComposer.Surface>
          </AgentComposer.Root>

          <AgentQuickStarts onSelect={setPrompt} />
        </section>
      </div>
    </section>
  );
}
