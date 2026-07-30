import { Comment, Folder } from '@repo/ui-kit/icons';
import { AppShell } from '@/shared/app-shell';

export interface AiHistoryProjectGroup {
  id: string;
  name: string;
  chats: readonly string[];
}

interface AiHistoryListProps {
  projectGroups: readonly AiHistoryProjectGroup[];
  standaloneChats: readonly string[];
}

export function AiHistoryList({
  projectGroups,
  standaloneChats,
}: AiHistoryListProps) {
  return (
    <nav aria-label='AI history navigation' className='space-y-5 px-2 py-3'>
      <section aria-labelledby='project-history-heading'>
        <AppShell.Menu.SectionLabel
          id='project-history-heading'
          role='heading'
          aria-level={3}
        >
          Projects
        </AppShell.Menu.SectionLabel>

        {projectGroups.length === 0 ? (
          <p className='px-2 py-3 text-section-label text-foreground-muted'>
            No project chats yet
          </p>
        ) : (
          <div className='mt-1 space-y-2'>
            {projectGroups.map((project, projectIndex) => (
              <section
                key={project.id}
                aria-labelledby={`project-history-${project.id}`}
              >
                <h4
                  id={`project-history-${project.id}`}
                  className='flex h-8 items-center gap-2 px-2 text-section-label font-medium text-foreground'
                >
                  <Folder
                    aria-hidden='true'
                    className='text-foreground-muted'
                  />
                  <span className='truncate'>{project.name}</span>
                </h4>
                <ol
                  aria-label={`${project.name} chats`}
                  className='space-y-0.5'
                >
                  {project.chats.map((title, chatIndex) => (
                    <li key={title}>
                      <HistoryRow
                        title={title}
                        selected={projectIndex === 0 && chatIndex === 0}
                        nested
                      />
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby='standalone-history-heading'>
        <AppShell.Menu.SectionLabel
          id='standalone-history-heading'
          role='heading'
          aria-level={3}
        >
          Chats
        </AppShell.Menu.SectionLabel>
        <ol aria-label='Standalone chats' className='mt-1 space-y-0.5'>
          {standaloneChats.map((title) => (
            <li key={title}>
              <HistoryRow title={title} />
            </li>
          ))}
        </ol>
      </section>
    </nav>
  );
}

function HistoryRow({
  title,
  selected = false,
  nested = false,
}: {
  title: string;
  selected?: boolean;
  nested?: boolean;
}) {
  if (nested) {
    return (
      <AppShell.Menu.NestedButton aria-pressed={selected}>
        <span className='min-w-0 flex-1 truncate'>{title}</span>
      </AppShell.Menu.NestedButton>
    );
  }

  return (
    <AppShell.Menu.Button pressed={selected}>
      <Comment
        aria-hidden='true'
        className='shrink-0 text-foreground-muted'
      />
      <span className='min-w-0 flex-1 truncate'>{title}</span>
    </AppShell.Menu.Button>
  );
}
