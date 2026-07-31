import type { TeamId } from '@repo/workspace';
import { AppShell } from '@/shared/app-shell';
import type { AiHistoryProjectGroup } from '../types';
import { ProjectHistoryGroup } from './ProjectHistoryGroup';

export function ProjectHistorySection({
  teamId,
  projectGroups,
}: {
  teamId: TeamId;
  projectGroups: readonly AiHistoryProjectGroup[];
}) {
  return (
    <AppShell.Menu.Section>
      <AppShell.Menu.Disclosure.Root defaultExpanded>
        <section aria-labelledby='project-history-heading'>
          <AppShell.Menu.SectionHeader
            id='project-history-heading'
            role='heading'
            aria-level={3}
          >
            <AppShell.Menu.Disclosure.Trigger>
              Projects
              <AppShell.Menu.Disclosure.Indicator />
            </AppShell.Menu.Disclosure.Trigger>
          </AppShell.Menu.SectionHeader>
          <AppShell.Menu.Disclosure.Content>
            {projectGroups.length === 0 ? (
              <AppShell.Menu.Indent>
                <p className='px-2 py-3 text-section-label text-foreground-muted'>
                  No project chats yet
                </p>
              </AppShell.Menu.Indent>
            ) : (
              <div className='flex flex-col gap-0.5'>
                {projectGroups.map((project) => (
                  <ProjectHistoryGroup
                    key={project.id}
                    teamId={teamId}
                    project={project}
                    selectedChatIndex={undefined}
                  />
                ))}
              </div>
            )}
          </AppShell.Menu.Disclosure.Content>
        </section>
      </AppShell.Menu.Disclosure.Root>
    </AppShell.Menu.Section>
  );
}
