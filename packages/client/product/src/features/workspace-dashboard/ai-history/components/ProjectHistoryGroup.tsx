import { Folder, Plus } from '@repo/ui-kit/icons';
import type { TeamId } from '@repo/workspace';
import { AppShell } from '@/shared/app-shell';
import type { AiHistoryProjectGroup as ProjectGroup } from '../types';
import { HistoryRow } from './HistoryRow';

interface ProjectHistoryGroupProps {
  teamId: TeamId;
  project: ProjectGroup;
  selectedChatIndex?: number;
}

export function ProjectHistoryGroup({
  teamId,
  project,
  selectedChatIndex,
}: ProjectHistoryGroupProps) {
  return (
    <AppShell.Menu.Disclosure.Root defaultExpanded>
      <AppShell.Menu.Indent>
        <section aria-labelledby={`project-history-${project.id}`}>
          <AppShell.Menu.SectionHeader
            id={`project-history-${project.id}`}
            role='heading'
            aria-level={4}
          >
            <AppShell.Menu.Disclosure.Trigger className='text-app-menu hover:text-foreground'>
              <Folder
                aria-hidden='true'
                size={14}
                className='shrink-0'
              />
              <span className='min-w-0 truncate'>{project.name}</span>
              <AppShell.Menu.Disclosure.Indicator />
              <Plus
                aria-hidden='true'
                size={14}
                className='pointer-events-none ml-auto shrink-0 text-foreground-subtle opacity-0 transition-opacity group-hover:opacity-100'
              />
            </AppShell.Menu.Disclosure.Trigger>
          </AppShell.Menu.SectionHeader>

          <AppShell.Menu.Disclosure.Content>
            <AppShell.Menu.Indent>
              <AppShell.Menu.List aria-label={`${project.name} chats`}>
                {project.chats.map((title, chatIndex) => (
                  <li key={title}>
                    <HistoryRow
                      teamId={teamId}
                      title={title}
                      selected={chatIndex === selectedChatIndex}
                    />
                  </li>
                ))}
              </AppShell.Menu.List>
            </AppShell.Menu.Indent>
          </AppShell.Menu.Disclosure.Content>
        </section>
      </AppShell.Menu.Indent>
    </AppShell.Menu.Disclosure.Root>
  );
}
