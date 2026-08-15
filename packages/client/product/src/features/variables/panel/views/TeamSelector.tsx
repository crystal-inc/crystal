import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useCurrentTeam,
  useWorkspaceCatalogState,
} from '@/features/workspace-catalog';

/**
 * The Tokens panel's Team row.
 *
 * Tokens are owned by the workspace DOCUMENT, not by a Team, so this row says
 * which Team's workspace is open — it never scopes, filters or re-homes Token
 * storage. The workspace catalog is the only Team authority, and its port
 * exposes exactly one current Team (`getCurrentTeam`), so the list this
 * renders is that Team. The control is the shared `Select`, which collapses
 * any number of Teams into a dropdown rather than expanding them inline, so
 * a catalog that later lists more Teams needs no new control here.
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
  const team = currentTeam.data;
  return <TeamSelectRow teams={team ? [team] : []} />;
}

function TeamSelectRow({
  teams,
}: {
  teams: readonly { id: string; name: string }[];
}) {
  const value = teams[0]?.id ?? '';
  return (
    <label className='flex items-center gap-2 px-3 py-2 shrink-0'>
      <span className='text-caption text-[var(--foreground-muted)] shrink-0'>
        Team
      </span>
      <Select
        value={value}
        // Every option IS the current Team, so a pick is the identity choice.
        // Switching Teams is a catalog capability that does not exist on the
        // port today, and inventing one here would make Tokens look
        // Team-scoped when they are document-scoped.
        onChange={() => undefined}
        options={teams.map((team) => ({ value: team.id, label: team.name }))}
        placeholder={teams.length === 0 ? 'No team' : ''}
        aria-label='Team'
        className='flex-1 min-w-0'
      />
    </label>
  );
}
