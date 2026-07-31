import { AppShell } from '@/shared/app-shell';
import type { AiHistoryProjectGroup } from '../types';
import { ProjectHistoryGroup } from './ProjectHistoryGroup';

export function ProjectHistorySection({
  projectGroups,
}: {
  projectGroups: readonly AiHistoryProjectGroup[];
}) {
  return (
    <section aria-labelledby='project-history-heading'>
      <AppShell.Menu.SectionHeader
        id='project-history-heading'
        role='heading'
        aria-level={3}
        className='pb-0! mt-4'
      >
        Projects
      </AppShell.Menu.SectionHeader>

      {projectGroups.length === 0 ? (
        <p className='px-4 py-3 text-section-label text-foreground-muted'>
          No project chats yet
        </p>
      ) : (
        <div className='mt-1 space-y-2'>
          {projectGroups.map((project, projectIndex) => (
            <ProjectHistoryGroup
              key={project.id}
              project={project}
              selectedChatIndex={undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}
