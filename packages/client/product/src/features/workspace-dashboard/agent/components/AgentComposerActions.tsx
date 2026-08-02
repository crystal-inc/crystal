import { Button } from '@repo/ui-kit/buttons/Button';
import { ArrowUp, ChevronDown, Plus, ShieldOff } from '@repo/ui-kit/icons';
import { AgentComposer } from '../agent-composer';
import { AGENT_MODEL_LABEL } from '../agentFixtures';

export function AgentComposerActions() {
  return (
    <AgentComposer.Actions>
      <div className='flex items-center gap-1'>
        <AgentComposer.ActionButton
          aria-label='Add context'
          icon={<Plus aria-hidden='true' size={16} />}
          className='size-8 p-0'
        />
        <AgentComposer.ActionButton
          icon={<ShieldOff aria-hidden='true' size={15} />}
        >
          Auto-approve
        </AgentComposer.ActionButton>
      </div>
      <div className='flex items-center gap-1'>
        <AgentComposer.ActionButton className='gap-1'>
          {AGENT_MODEL_LABEL}
          <ChevronDown aria-hidden='true' size={13} />
        </AgentComposer.ActionButton>
        <Button
          aria-label='Submit prompt'
          disabled
          icon={<ArrowUp aria-hidden='true' size={16} strokeWidth={2} />}
          variant='primary'
          className='size-8 rounded-xl p-0'
        />
      </div>
    </AgentComposer.Actions>
  );
}
