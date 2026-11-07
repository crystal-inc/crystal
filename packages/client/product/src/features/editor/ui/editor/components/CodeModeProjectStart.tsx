import { type FocusEvent, useId, useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Folder, Frame, Github } from '@repo/ui-kit/icons';
import { useCodeModeProjectStart } from '@/features/editor/core/code-mode/useCodeModeProjectStart';
import { useCodeModeSourcePreview } from '@/features/editor/core/code-mode/useCodeModeSourcePreview';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspaceProjects } from '@/features/editor/core/code-projects/useWorkspaceProjects';
import { useGithubRepositoryPrefetch } from '@/features/github/queries/useGithubRepositoryPrefetch';
import { ProjectConnection } from '@/features/editor/ui/code-projects/ProjectConnection';
import { CodeModeSourceStack } from './CodeModeSourceStack';
import './codeModeProjectStart.css';

const SOURCE_HINTS = {
  canvas: 'Click PiP, then select an element to give Crystal context.',
  repository: 'Not on this computer yet? Bring your project from GitHub.',
  local: 'Already have the project on this computer? Choose its folder.',
};
type Source = keyof typeof SOURCE_HINTS;

/** The source chooser fills the app opening until the user actually starts a project. */
export function CodeModeProjectStart() {
  useGithubRepositoryPrefetch();
  const start = useCodeModeProjectStart();
  const canvas = useCodeModeSourcePreview();
  const hintId = useId();
  const [hoveredSource, setHoveredSource] = useState<Source | null>(null);
  const [focusedSource, setFocusedSource] = useState<Source | null>(null);
  const [githubOpen, setGithubOpen] = useState(false);
  const activeSource = hoveredSource ?? focusedSource;

  function hintEvents(source: Source) {
    return {
      onPointerEnter: () => setHoveredSource(source),
      onPointerLeave: () => setHoveredSource(null),
      onFocus: (event: FocusEvent<HTMLSpanElement>) => {
        if (event.target.matches(':focus-visible')) setFocusedSource(source);
      },
      onBlur: () => setFocusedSource(null),
    };
  }

  if (githubOpen)
    return <CodeModeGithubSource onClose={() => setGithubOpen(false)} />;
  return (
    <div className='code-mode-project-start pointer-events-auto absolute inset-0 flex flex-col overflow-auto rounded-xl p-6 pb-56'>
      <div className='code-mode-project-start__content'>
        <CodeModeSourceStack canvasName={canvas.name} canvasUrl={canvas.url} />
        <div>
          <h2 className='text-display font-medium tracking-tight'>
            Start a project
          </h2>
          <p className='mt-1 text-label text-app-label-muted'>
            Build from canvas or bring your code
          </p>
        </div>
        <div className='code-mode-project-start__actions mt-5'>
          <span className='inline-flex' {...hintEvents('repository')}>
            <Button
              data-source='repository'
              icon={<Github size={14} aria-hidden='true' />}
              aria-describedby={
                activeSource === 'repository' ? hintId : undefined
              }
              disabled={!start.canConnectRepository}
              onClick={() => setGithubOpen(true)}
            >
              Connect repository
            </Button>
          </span>
          <span className='inline-flex' {...hintEvents('canvas')}>
            <Button
              variant='primary'
              data-source='canvas'
              icon={<Frame size={14} aria-hidden='true' />}
              aria-describedby={activeSource === 'canvas' ? hintId : undefined}
              onClick={start.openCanvas}
            >
              Open canvas
            </Button>
          </span>
          <span className='inline-flex' {...hintEvents('local')}>
            <Button
              data-source='local'
              icon={<Folder size={14} aria-hidden='true' />}
              aria-describedby={activeSource === 'local' ? hintId : undefined}
              disabled={!start.canPickDirectory || start.picking}
              onClick={() => void start.chooseFolder()}
            >
              {start.picking ? 'Choosing folder…' : 'Choose folder'}
            </Button>
          </span>
        </div>
        <p
          id={hintId}
          className='code-mode-project-start__hint mt-4 text-caption text-app-label-muted'
          aria-live='polite'
        >
          {activeSource ? SOURCE_HINTS[activeSource] : null}
        </p>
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

function CodeModeGithubSource({ onClose }: { onClose(): void }) {
  const { document } = useCanvasSession();
  const projects = useWorkspaceProjects(document.id);
  return (
    <ProjectConnection
      document={document}
      placement='pane'
      initialSource='repository'
      batch={{
        projects: projects.projects,
        importing: projects.importing,
        enqueue: projects.enqueueImports,
      }}
      onChooseLocal={() => void projects.pickProject()}
      onClose={onClose}
    />
  );
}
