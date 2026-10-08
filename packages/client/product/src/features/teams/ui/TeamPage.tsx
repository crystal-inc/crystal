import type { TeamId } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { useTeamRoute } from '../core/hooks/useTeamRoute';
export function TeamPage({
  teamId,
  section,
}: {
  teamId: TeamId;
  section?: string;
}) {
  const { team, projects } = useTeamRoute(teamId);
  const { navigate } = useNavigation();
  if (team.isPending)
    return (
      <p role='status' className='p-6'>
        Loading team…
      </p>
    );
  if (team.isError)
    return (
      <div role='alert' className='p-6'>
        Team could not load.{' '}
        <button onClick={() => void team.refetch()}>Retry</button>
      </div>
    );
  if (!team.data)
    return (
      <p role='alert' className='p-6'>
        This team is unavailable to your account.
      </p>
    );
  return (
    <section
      className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6'
      aria-label={section ? 'Team settings' : 'Team projects'}
    >
      <div>
        <p className='text-caption text-foreground-muted'>Independent team</p>
        <h1 className='text-title font-semibold'>
          {team.data.name}
          {section ? ' settings' : ''}
        </h1>
        {team.data.description ? (
          <p className='text-label text-foreground-muted'>
            {team.data.description}
          </p>
        ) : null}
      </div>
      {section ? (
        <dl className='text-label'>
          <dt>Your role</dt>
          <dd>{team.data.role ?? 'Local team'}</dd>
          <dt>Content access</dt>
          <dd>{team.data.contentAccess ?? 'Local workspace'}</dd>
        </dl>
      ) : (
        <>
          <button
            className='self-start rounded-lg px-2 py-1 text-label hover:bg-app-control focus-visible:outline-2 focus-visible:outline-accent'
            onClick={() =>
              navigate({ screen: 'team-settings', teamId, section: 'general' })
            }
          >
            Team settings
          </button>
          {projects.isPending ? (
            <p role='status'>Loading projects…</p>
          ) : projects.isError ? (
            <p role='alert'>
              Projects could not load.{' '}
              <button onClick={() => void projects.refetch()}>Retry</button>
            </p>
          ) : projects.data.length === 0 ? (
            <p className='text-label text-foreground-muted'>No projects yet.</p>
          ) : (
            <ul className='space-y-2'>
              {projects.data
                .filter((project) => project.trashedAt === null)
                .map((project) => (
                  <li key={project.id}>
                    <button
                      className='w-full rounded-lg bg-app-control p-3 text-left text-label focus-visible:outline-2 focus-visible:outline-accent'
                      onClick={() =>
                        navigate({ screen: 'project', projectId: project.id })
                      }
                    >
                      {project.name}
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
