import { useSyncExternalStore } from 'react';
import { useCodeModeProject } from '@/features/editor/core/code-mode/CodeModeContext';

/** Startup belongs to the shared code_project host; this surface only shows progress and retries. */
export function CodeModeStartingProject() {
  const project = useCodeModeProject();
  if (!project) return null;
  return <ProjectStartup project={project} />;
}
function ProjectStartup({
  project,
}: {
  project: NonNullable<ReturnType<typeof useCodeModeProject>>;
}) {
  const state = useSyncExternalStore(project.subscribe, project.getSnapshot);
  return (
    <div
      className='absolute inset-0 grid place-items-center rounded-xl bg-app-surface pointer-events-auto'
      role='status'
      aria-live='polite'
    >
      <div className='flex max-w-md flex-col items-center gap-3 px-6 text-center'>
        <p className='text-title text-app-label-muted'>
          {state.phase === 'unavailable'
            ? 'Project previews are available in the desktop app.'
            : state.phase === 'failed'
              ? 'Project couldn’t start'
              : 'Starting project…'}
        </p>
        {state.phase === 'failed' ? (
          <>
            <p className='text-label text-app-label-muted'>{state.error}</p>
            <button
              type='button'
              className='rounded-lg bg-app-control px-3 py-2 text-label text-foreground'
              onClick={() => void project.ensure()}
            >
              Try again
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
