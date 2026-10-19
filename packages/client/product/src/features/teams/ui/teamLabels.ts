import type { Team } from '@repo/workspace';

/** The old local bootstrap name is a device catalog, not a shared team. Persisted names/IDs stay intact. */
export function teamDisplayName(
  team: Pick<Team, 'name'> & { authority?: 'local' | 'hosted' },
): string {
  return team.authority !== 'hosted' && team.name === 'Default'
    ? 'On this device'
    : team.name;
}
