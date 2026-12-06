import { Button } from '@repo/ui-kit/buttons/Button';
import { StatusMessage } from './StatusMessage';
import { StatusScreenFrame } from './StatusScreenFrame';

export function UnavailableScreen({
  title,
  onRetry,
  retryLabel = 'Try again',
}: {
  readonly title: string;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
}) {
  return (
    <StatusScreenFrame className='flex min-h-dvh items-center justify-center px-6 py-12'>
      <StatusMessage
        title={title}
        className='[overflow-wrap:anywhere]'
        actions={
          onRetry ? (
            <Button variant='primary' onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : undefined
        }
      />
    </StatusScreenFrame>
  );
}
