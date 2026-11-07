import { Button } from '@repo/ui-kit/buttons/Button';
import type { InlineNoticeSeverity } from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import { StatusMessage } from '@/shared/app-shell/layouts/StatusMessage';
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
  readonly severity?: InlineNoticeSeverity;
}

/**
 * The single terminal state for opening and running an editor canvas.
 *
 * It owns the escape route as part of the state itself, so an acquisition or
 * renderer failure cannot replace the editor chrome and strand the user. It
 * speaks in the product's one status message, so every screen that cannot be
 * shown looks the same.
 */
export function EditorFailureScreen({
  title,
  message,
  detail,
  onBack,
  action,
  placement = 'screen',
  severity = 'error',
}: EditorFailureScreenProps) {
  const overlay = placement === 'overlay';

  return (
    <EditorStatusFrame onBack={onBack} placement={placement}>
      <div className='absolute inset-0 flex items-center justify-center px-6'>
        <StatusMessage
          tone={severity}
          title={title}
          description={message}
          detail={detail}
          className={cn(
            overlay &&
              'rounded-[16px] bg-app-surface p-6 [box-shadow:var(--app-raised-shadow)]',
          )}
          actions={
            action ? (
              <Button variant='primary' onClick={action.onClick}>
                {action.label}
              </Button>
            ) : undefined
          }
        />
      </div>
    </EditorStatusFrame>
  );
}
