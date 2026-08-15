import { Select } from '@repo/ui-kit/inputs/Select';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { Team, TeamId } from '@repo/workspace';
import {
  useCurrentTeam,
  useSetCurrentTeamMutation,
  useTeams,
  useWorkspaceCatalogState,
} from '@/features/workspace-catalog';

/**
 * The Tokens panel's Team row.
 *
 * Picking a Team switches the Team in CONTEXT through the catalog's real
 * switching contract — the same one the rest of the product reads its
 * Team-scoped state from. It never moves content: Tokens are owned by the
 * workspace document, which keeps the Team it was created under, so switching
 * here changes what the surrounding surfaces resolve against and leaves the
 * open document untouched.
 *
 * With one Team available the list has one option, and choosing it still goes
 * through that contract rather than short-circuiting to a no-op.
 */
export function TeamSelector() {
  const catalog = useWorkspaceCatalogState();

  // The editor mounts without a ready catalog (private browsing, exhausted
  // quota, a host that ships none). It degrades to an empty control rather
  // than taking the Tokens panel down with it.
  if (catalog?.status !== 'ready') return <TeamSelectRow teams={[]} />;
  return <ReadyTeamSelector />;
}

function ReadyTeamSelector() {
  const currentTeam = useCurrentTeam();
  const teams = useTeams();
  const setCurrentTeam = useSetCurrentTeamMutation();

  // Until the listing lands, the current Team is the one option we can name —
  // so the control shows the truth it already has instead of going blank.
  const available = teams.data ?? (currentTeam.data ? [currentTeam.data] : []);

  return (
    <TeamSelectRow
      teams={available}
      selectedTeamId={currentTeam.data?.id ?? null}
      onSelect={(teamId) => {
        setCurrentTeam.mutate(teamId, {
          onSuccess: (result) => {
            if (!result.ok) notify('That team is no longer available', { error: true });
          },
          onError: () => notify('Could not switch team', { error: true }),
        });
      }}
    />
  );
}

function TeamSelectRow({
  teams,
  selectedTeamId = null,
  onSelect,
}: {
  teams: readonly Team[];
  selectedTeamId?: TeamId | null;
  onSelect?: (teamId: TeamId) => void;
}) {
  return (
    <label className='flex items-center gap-2 px-3 py-2 shrink-0'>
      <span className='text-caption text-[var(--foreground-muted)] shrink-0'>
        Team
      </span>
      <Select
        value={selectedTeamId ?? ''}
        onChange={(next) => onSelect?.(next as TeamId)}
        options={teams.map((team) => ({ value: team.id, label: team.name }))}
        placeholder={teams.length === 0 ? 'No team' : ''}
        aria-label='Team'
        className='flex-1 min-w-0'
      />
    </label>
  );
}
