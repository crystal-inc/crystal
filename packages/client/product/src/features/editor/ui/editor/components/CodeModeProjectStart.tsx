import { Button } from '@repo/ui-kit/buttons/Button';
import { Folder, Frame } from '@repo/ui-kit/icons';
import { useCodeModeProjectStart } from '@/features/editor/core/code-mode/useCodeModeProjectStart';
import { useCodeModeSourcePreview } from '@/features/editor/core/code-mode/useCodeModeSourcePreview';
import { CodeModeSourceStack } from './CodeModeSourceStack';
import './codeModeProjectStart.css';

/** The source chooser fills the app opening until the user actually starts a project. */
export function CodeModeProjectStart({
  onFocusChat,
}: {
  onFocusChat?: () => void;
}) {
  const start = useCodeModeProjectStart();
  const canvasUrl = useCodeModeSourcePreview();
  return (
    <div className='code-mode-project-start pointer-events-auto absolute inset-0 flex flex-col overflow-auto rounded-xl p-6 pb-56'>
      <div className='code-mode-project-start__content'>
        <CodeModeSourceStack canvasUrl={canvasUrl} />
        <h2 className='text-display font-medium tracking-tight'>
          Start a project
        </h2>
        <div className='code-mode-project-start__actions mt-3.5'>
          <Button
            variant='primary'
            icon={<Frame size={14} aria-hidden='true' />}
            onClick={start.openCanvas}
          >
            Open canvas
          </Button>
          <Button
            icon={<Folder size={14} aria-hidden='true' />}
            disabled={!start.canPickDirectory || start.picking}
            onClick={() => void start.chooseFolder()}
          >
            {start.picking ? 'Choosing folder…' : 'Choose folder'}
          </Button>
        </div>
        {start.available && onFocusChat && (
          <button
            type='button'
            className='mt-3 min-h-7 cursor-pointer text-caption text-app-label-muted underline-offset-3 hover:text-foreground hover:underline'
            onClick={onFocusChat}
          >
            Paste a repository link in chat.
          </button>
        )}
        {start.error && (
          <p className='mt-4 text-label text-danger' role='alert'>
            {start.error}
          </p>
        )}
        {!start.available && (
          <p className='mt-4 text-label text-app-label-muted'>
            Project previews are available in the desktop app.
          </p>
        )}
      </div>
    </div>
  );
}
