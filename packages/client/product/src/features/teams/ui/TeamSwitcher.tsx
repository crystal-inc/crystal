import type { TeamId } from '@repo/workspace';
import { useTeamSelection } from '../core/hooks/useTeamSelection';

export function TeamSwitcher() {
  const selection = useTeamSelection();
  return (
    <div className='px-2 pb-3 pt-2'>
      <label
        className='text-caption text-foreground-muted'
        htmlFor='workspace-context'
      >
        Workspace context
      </label>
      <select
        id='workspace-context'
        className='mt-1 h-9 w-full rounded-lg bg-app-control px-2 text-label text-foreground focus-visible:outline-2 focus-visible:outline-accent'
        value={selection.selectedTeamId ?? ''}
        disabled={selection.isPending || selection.isSelecting}
        onChange={(event) =>
          event.target.value
            ? selection.selectTeam(event.target.value as TeamId)
            : selection.selectPersonalSpace()
        }
      >
        <option value=''>Personal space</option>
        {selection.teams.map((team) => (
          <option key={team.id} value={team.id}>
            {team.name}
          </option>
        ))}
      </select>
      {selection.isPending ? (
        <p role='status' className='text-caption text-foreground-muted'>
          Loading teams…
        </p>
      ) : null}
      {selection.isError ? (
        <p role='alert' className='text-caption'>
          Teams could not load.{' '}
          <button type='button' onClick={selection.retry}>
            Retry
          </button>
        </p>
      ) : null}
      {selection.selectionError ? (
        <p role='alert' className='text-caption'>
          Could not switch context. Please try again.
        </p>
      ) : null}
    </div>
  );
}
