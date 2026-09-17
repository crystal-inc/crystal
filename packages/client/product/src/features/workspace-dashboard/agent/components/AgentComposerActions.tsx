import { Button } from '@repo/ui-kit/buttons/Button';
import { ArrowUp } from '@repo/ui-kit/icons';
import { AgentComposer } from '../agent-composer';

export function AgentComposerActions({
  pending,
  disabled,
  onSubmit,
}: Readonly<{ pending: boolean; disabled: boolean; onSubmit(): void }>) {
  return (
    <AgentComposer.Actions>
      <span className='text-label text-foreground-muted'>
        New draft workspace
      </span>
      <Button
        aria-label='Generate design'
        disabled={pending || disabled}
        onClick={onSubmit}
        icon={<ArrowUp aria-hidden='true' size={16} strokeWidth={2} />}
        variant='primary'
        className='rounded-xl'
      >
        {pending ? 'Opening…' : 'Generate design'}
      </Button>
    </AgentComposer.Actions>
  );
}
