import { useDefaultTeam } from '@/features/teams/queries/useDefaultTeam';
import { LoadingStatus } from '@/shared/components/LoadingStatus';
import { useId, useRef, useState, type CSSProperties } from 'react';
import { Dialog } from '@repo/ui-kit/containers/Dialog';
import { cn } from '@repo/ui-kit/utils/cn';
import { File, Folder, Search } from '@repo/ui-kit/icons';
import type { ProjectId, TeamId } from '@repo/workspace';
import {
  useCatalogNavigation,
  useProjects,
  useTabWorkspaceOptions,
} from '@/features/workspace-catalog';
import { WORK_SURFACE_CORNER_RADIUS } from '@/shared/app-shell/metrics';

/** The floating chrome's own surface, so search reads as the editor's tab palette does. */
const SURFACE_STYLE: CSSProperties = {
  background: 'var(--floating-bg)',
  boxShadow: 'var(--floating-shadow)',
  borderRadius: WORK_SURFACE_CORNER_RADIUS,
};

/** Results shown at once; typing narrows them. */
const RESULT_LIMIT = 50;

type SearchResult =
  | { readonly kind: 'file'; readonly id: string; readonly name: string }
  | {
      readonly kind: 'project';
      readonly id: ProjectId;
      readonly name: string;
      readonly teamId: TeamId;
      readonly local: boolean;
    };

interface DashboardSearchProps {
  onClose(): void;
  /**
   * Selects the team, then opens the project. It belongs to whoever outlives this dialog: the
   * dialog closes on the pick, and a selection whose owner is gone does not navigate.
   */
  onOpenLocalProject(teamId: TeamId, projectId: ProjectId): void;
}

/** Case- and accent-insensitive: "cafe" finds "Café". */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/**
 * Finds a file or a project by name. It reads catalog metadata only, the same index the editor's
 * tab palette uses, so searching never opens a document. Files come from every place the account
 * can reach (Drafts, shared, recents, every project); projects from the team the sidebar lists.
 */
export function DashboardSearch({
  onClose,
  onOpenLocalProject,
}: DashboardSearchProps) {
  return (
    <Dialog
      open
      onClose={onClose}
      closeOnOutsideClick
      ariaLabel='Search files and projects'
      surface='bare'
      style={SURFACE_STYLE}
      className='w-[min(520px,calc(100vw-32px))] overflow-hidden'
      backdropClassName='items-start pt-[14vh]'
    >
      <SearchBody onClose={onClose} onOpenLocalProject={onOpenLocalProject} />
    </Dialog>
  );
}

function SearchBody({ onClose, onOpenLocalProject }: DashboardSearchProps) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const { navigate } = useCatalogNavigation();
  const files = useTabWorkspaceOptions();
  const { team } = useDefaultTeam();
  const projects = useProjects(team?.id ?? null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const needle = normalize(query.trim());
  const all: SearchResult[] = [
    ...(team
      ? (projects.data ?? [])
          .filter((project) => project.trashedAt === null)
          .map((project) => ({
            kind: 'project' as const,
            id: project.id,
            name: project.name,
            teamId: team.id,
            local: !('authority' in team) || team.authority !== 'hosted',
          }))
      : []),
    ...(files.data ?? []).map((file) => ({
      kind: 'file' as const,
      id: file.id,
      name: file.name,
    })),
  ];
  const results = (
    needle ? all.filter((item) => normalize(item.name).includes(needle)) : all
  ).slice(0, RESULT_LIMIT);
  const active = results[Math.min(activeIndex, results.length - 1)];

  const open = (item: SearchResult) => {
    onClose();
    if (item.kind === 'file')
      navigate({ screen: 'editor', workspaceId: item.id });
    else if (item.local) onOpenLocalProject(item.teamId, item.id);
    else navigate({ screen: 'project', projectId: item.id });
  };

  return (
    <div className='flex max-h-[min(440px,70dvh)] flex-col'>
      <div className='flex h-12 shrink-0 items-center gap-3 px-4'>
        <Search
          size={15}
          strokeWidth={1.6}
          aria-hidden='true'
          className='shrink-0 text-app-label-faint'
        />
        <input
          autoFocus
          type='text'
          role='combobox'
          aria-label='Search files and projects'
          aria-expanded={true}
          aria-autocomplete='list'
          aria-controls={id}
          aria-activedescendant={
            active ? `${id}-${active.kind}-${active.id}` : undefined
          }
          autoComplete='off'
          spellCheck={false}
          placeholder='Search files and projects…'
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            // Another search is another list: it starts at its top.
            setActiveIndex(0);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setActiveIndex((index) =>
                results.length === 0
                  ? 0
                  : (index + step + results.length) % results.length,
              );
            }
            if (event.key === 'Enter' && active) {
              event.preventDefault();
              open(active);
            }
          }}
          className='h-full min-w-0 flex-1 border-0 bg-transparent text-[13px] leading-5 text-app-ink outline-none placeholder:text-app-label-faint'
        />
        <kbd className='shrink-0 font-sans text-caption text-app-label-faint'>
          esc
        </kbd>
      </div>
      <div
        aria-hidden='true'
        className='mx-4 h-px shrink-0 bg-[var(--panel-separator)]'
      />
      <div
        ref={list}
        role='listbox'
        id={id}
        aria-label='Files and projects'
        className='min-h-0 overflow-y-auto p-2'
      >
        {results.map((item) => {
          const selected = item === active;
          const Icon = item.kind === 'project' ? Folder : File;
          return (
            <button
              key={`${item.kind}-${item.id}`}
              id={`${id}-${item.kind}-${item.id}`}
              type='button'
              role='option'
              aria-selected={selected}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(results.indexOf(item))}
              onClick={() => open(item)}
              className={cn(
                'flex h-[30px] w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] leading-5 outline-none transition-colors',
                selected
                  ? 'bg-[var(--editor-list-control)] text-app-ink'
                  : 'text-app-label-muted',
              )}
            >
              <Icon
                size={14}
                strokeWidth={1.6}
                aria-hidden='true'
                className='shrink-0'
              />
              <span className='min-w-0 flex-1 truncate'>{item.name}</span>
              <span className='shrink-0 text-label text-app-label-faint'>
                {item.kind === 'project' ? 'Project' : 'File'}
              </span>
            </button>
          );
        })}
        {files.isPending ? (
          <LoadingStatus label='Loading files' />
        ) : files.isError ? (
          <p
            role='alert'
            className='px-2.5 py-2 text-label text-app-label-faint'
          >
            Some files could not load.
          </p>
        ) : results.length === 0 ? (
          <p className='px-2.5 py-6 text-center text-label text-app-label-faint'>
            No matches.
          </p>
        ) : null}
      </div>
    </div>
  );
}
