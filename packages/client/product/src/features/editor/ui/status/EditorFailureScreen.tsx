import { Button } from '@repo/ui-kit/buttons/Button';
import { cn } from '@repo/ui-kit/utils/cn';
import { EditorStatusFrame } from './EditorStatusFrame';

interface EditorFailureAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface EditorFailureScreenProps {
  readonly title: string;
  readonly message: string;
  readonly detail?: string;
  readonly onBack: () => void;
  readonly action?: EditorFailureAction;
  readonly placement?: 'screen' | 'overlay';
}

/**
 * The single terminal state for opening and running an editor canvas.
 *
 * It owns the escape route as part of the state itself, so an acquisition or
 * renderer failure cannot replace the editor chrome and strand the user.
 */
export function EditorFailureScreen({
  title,
  message,
  detail,
  onBack,
  action,
  placement = 'screen',
}: EditorFailureScreenProps) {
  const overlay = placement === 'overlay';

  return (
    <EditorStatusFrame onBack={onBack} placement={placement}>
      <div className='absolute inset-0 flex items-center justify-center px-6'>
        <div
          role='alert'
          className={cn(
            'max-w-lg text-center',
            overlay &&
              'rounded-lg border border-[var(--panel-separator)] bg-[var(--color-surface-tertiary)] px-6 py-5 shadow-lg',
          )}
        >
          <p className='text-title font-semibold text-foreground'>{title}</p>
          <p className='mt-2 text-section-label text-foreground-muted'>
            {message}
          </p>
          {detail ? (
            <p className='mt-3 text-caption text-foreground-subtle'>{detail}</p>
          ) : null}
          {action ? (
            <Button className='mt-4' onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
        </div>
      </div>
    </EditorStatusFrame>
  );
}
