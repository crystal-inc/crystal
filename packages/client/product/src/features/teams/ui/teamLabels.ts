import type { Team } from '@repo/workspace';

/**
 * The local bootstrap team is the person's one library, not a shared team, so it carries the
 * product's name rather than "Default". Persisted names/IDs stay intact.
 */
export function teamDisplayName(
  team: Pick<Team, 'name'> & { authority?: 'local' | 'hosted' },
): string {
  return team.authority !== 'hosted' && team.name === 'Default'
    ? 'Crystal'
    : team.name;
}
