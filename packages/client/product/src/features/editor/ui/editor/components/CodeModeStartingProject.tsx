import { useSyncExternalStore } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { CodeModeProjectStart } from './CodeModeProjectStart';
import { useCodeModeProject } from '@/features/editor/core/code-mode/CodeModeContext';

/** Startup belongs to the shared code_project host; this surface only shows progress and retries. */
export function CodeModeStartingProject({
  onFocusChat,
}: {
  onFocusChat?: () => void;
}) {
  const project = useCodeModeProject();
  if (!project) return null;
  return <ProjectStartup project={project} onFocusChat={onFocusChat} />;
}
function ProjectStartup({
  project,
  onFocusChat,
}: {
  project: NonNullable<ReturnType<typeof useCodeModeProject>>;
  onFocusChat?: () => void;
}) {
  const state = useSyncExternalStore(project.subscribe, project.getSnapshot);
  if (
    state.phase === 'idle' ||
    state.phase === 'choosing-source' ||
    state.phase === 'unavailable'
  )
    return (
      <CodeModeProjectStart
        onFocusChat={onFocusChat}
        replaceMain={state.phase === 'choosing-source'}
      />
    );
  if (state.phase === 'opened') return null;
  return (
    <div
      className='absolute inset-0 grid place-items-center rounded-xl pointer-events-auto'
      style={{
        backgroundColor:
          'var(--code-preview-background, var(--app-surface-bg))',
      }}
      role='status'
      aria-live='polite'
    >
      <div className='flex max-w-md flex-col items-center gap-3 px-6 text-center'>
        <p className='text-title text-app-label-muted'>
          {state.phase === 'failed'
            ? 'Project couldn’t start'
            : 'Starting project…'}
        </p>
        {state.phase === 'failed' ? (
          <>
            <p className='text-label text-app-label-muted'>{state.error}</p>
            <div className='flex gap-2'>
              <Button onClick={() => void project.chooseSource()}>
                Choose another source
              </Button>
              <Button onClick={() => void project.ensure()}>Try again</Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
