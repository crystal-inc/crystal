import type { Project } from '@repo/workspace';
import { Comment, Folder } from '@repo/ui-kit/icons';
import {
  PROJECT_CHAT_TITLES,
  STANDALONE_CHAT_TITLES,
} from './historyFixtures';

interface AiHistoryListProps {
  projects: readonly Project[];
}

export function AiHistoryList({ projects }: AiHistoryListProps) {
  const visibleProjects = projects.filter((project) => project.trashedAt === null);

  return (
    <nav aria-label='AI history navigation' className='space-y-5 px-2 py-3'>
      <section aria-labelledby='project-history-heading'>
        <h3
          id='project-history-heading'
          className='px-2 text-label font-medium text-foreground-subtle'
        >
          Projects
        </h3>

        {visibleProjects.length === 0 ? (
          <p className='px-2 py-3 text-section-label text-foreground-muted'>
            No project chats yet
          </p>
        ) : (
          <div className='mt-1 space-y-2'>
            {visibleProjects.map((project, projectIndex) => (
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
                    size={15}
                    className='text-foreground-muted'
                  />
                  <span className='truncate'>{project.name}</span>
                </h4>
                <ol className='space-y-0.5'>
                  {PROJECT_CHAT_TITLES.slice(
                    projectIndex % PROJECT_CHAT_TITLES.length,
                    Math.min(
                      PROJECT_CHAT_TITLES.length,
                      (projectIndex % PROJECT_CHAT_TITLES.length) + 2,
                    ),
                  ).map((title, chatIndex) => (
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
        <h3
          id='standalone-history-heading'
          className='px-2 text-label font-medium text-foreground-subtle'
        >
          Chats
        </h3>
        <ol className='mt-1 space-y-0.5'>
          {STANDALONE_CHAT_TITLES.map((title) => (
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
  return (
    <button
      type='button'
      aria-pressed={selected}
      className={`flex min-h-8 w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-section-label transition-colors hover:bg-app-control-hover ${
        nested ? 'pl-7' : 'pl-2'
      } ${selected ? 'bg-app-control text-foreground' : 'text-foreground-secondary'}`}
    >
      {!nested ? (
        <Comment
          aria-hidden='true'
          size={14}
          className='shrink-0 text-foreground-muted'
        />
      ) : null}
      <span className='min-w-0 flex-1 truncate'>{title}</span>
    </button>
  );
}
