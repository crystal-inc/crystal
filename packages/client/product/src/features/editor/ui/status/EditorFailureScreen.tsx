import {
  InlineNotice,
  type InlineNoticeSeverity,
} from '@repo/ui-kit/feedback/InlineNotice';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_FOREGROUND_Z_INDEX,
} from '@/shared/app-shell';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from './EditorBackButton';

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
 * renderer failure cannot replace the editor chrome and strand the user.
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
    <div
      className={cn(
        'w-full overflow-hidden',
        overlay
          ? 'absolute inset-0 min-h-0 bg-[var(--background)]/80 backdrop-blur-sm'
          : 'relative min-h-screen bg-bg',
      )}
      style={overlay ? { zIndex: APP_SHELL_FOREGROUND_Z_INDEX } : undefined}
    >
      <div
        aria-hidden='true'
        className='macos-titlebar-drag-region absolute inset-x-0 top-0'
        data-tauri-drag-region
        style={{ height: APP_SHELL_BAR_HEIGHT }}
      />
      <div
        className='pointer-events-auto absolute left-0 top-0 z-10 flex items-center'
        style={{
          height: APP_SHELL_BAR_HEIGHT,
          marginLeft: EDITOR_BACK_BUTTON_LEADING_OFFSET,
        }}
      >
        <EditorBackButton onClick={onBack} />
      </div>

      <div className='absolute inset-0 flex items-center justify-center px-6'>
        <InlineNotice
          appearance='surface'
          severity={severity}
          action={action}
          className={cn(
            'w-full max-w-lg',
            overlay &&
              'rounded-xl bg-[var(--color-surface-elevated)] p-6 shadow-lg',
          )}
        >
          <p className='font-medium'>{title}</p>
          <p className='mt-1'>{message}</p>
          {detail ? <p className='mt-2'>{detail}</p> : null}
        </InlineNotice>
      </div>
    </div>
  );
}
