import { Button } from '@repo/ui-kit/buttons/Button';
import { Folder, Frame } from '@repo/ui-kit/icons';
import { useState } from 'react';
import { getClientHost } from '@/platform';
import { useCodeModeDockActions } from '@/features/editor/core/code-mode/useCodeModeDockActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { ProjectConnection } from '@/features/editor/ui/code-projects/ProjectConnection';
import { useCodeModeSourcePreview } from '@/features/editor/core/code-mode/useCodeModeSourcePreview';
import { CodeModeSourceStack } from './CodeModeSourceStack';
import './codeModeProjectStart.css';

/** The source chooser fills the app opening until the user actually starts a project. */
export function CodeModeProjectStart({
  onFocusChat,
  replaceMain,
}: {
  onFocusChat?: () => void;
  replaceMain: boolean;
}) {
  const { showCurrentCanvas } = useCodeModeDockActions();
  const [connecting, setConnecting] = useState(false);
  const available = !!getClientHost().localAi?.codeProject;
  const canvasUrl = useCodeModeSourcePreview();
  return (
    <div className='code-mode-project-start pointer-events-auto absolute inset-0 flex flex-col overflow-auto rounded-xl p-6 pb-56'>
      <div className='code-mode-project-start__content'>
        <CodeModeSourceStack canvasUrl={canvasUrl} />
        <h2 className='text-display font-medium tracking-tight'>
          Start a project
        </h2>
        {available && (
          <p className='mt-2 text-label text-app-label-muted'>
            Select a frame on the canvas, then{' '}
            {onFocusChat ? (
              <button
                type='button'
                className='cursor-pointer underline decoration-current/40 underline-offset-3 hover:text-foreground hover:decoration-current'
                onClick={onFocusChat}
              >
                ask in chat
              </button>
            ) : (
              'ask in chat'
            )}{' '}
            to build it.
          </p>
        )}
        <div className='code-mode-project-start__actions mt-3.5'>
          <Button
            variant='primary'
            icon={<Frame size={14} aria-hidden='true' />}
            onClick={showCurrentCanvas}
          >
            Open canvas
          </Button>
          <Button
            icon={<Folder size={14} aria-hidden='true' />}
            disabled={!available}
            onClick={() => setConnecting(true)}
          >
            Choose folder
          </Button>
        </div>
        {available && onFocusChat && (
          <button
            type='button'
            className='mt-3 min-h-7 cursor-pointer text-caption text-app-label-muted underline-offset-3 hover:text-foreground hover:underline'
            onClick={onFocusChat}
          >
            Paste a repository link in chat.
          </button>
        )}
        {!available && (
          <p className='mt-4 text-label text-app-label-muted'>
            Project previews are available in the desktop app.
          </p>
        )}
      </div>
      {connecting && (
        <CodeProjectConnection
          replaceMain={replaceMain}
          onClose={() => setConnecting(false)}
        />
      )}
    </div>
  );
}

function CodeProjectConnection({
  replaceMain,
  onClose,
}: {
  replaceMain: boolean;
  onClose(): void;
}) {
  const document = useWorkspaceDoc();
  const projects = useWorkspaceProjects(document.id);
  return (
    <ProjectConnection
      document={document}
      projects={projects.projects}
      importing={projects.importing}
      enqueue={(folders) => projects.enqueueImports(folders, replaceMain)}
      onClose={onClose}
    />
  );
}
