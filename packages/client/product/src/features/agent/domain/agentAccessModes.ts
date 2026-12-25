import type { AgentAccessMode, AgentCatalogEntry } from '@repo/api-contracts';

type AccessModeEntry = Pick<
  AgentCatalogEntry,
  'accessModes' | 'defaultAccessMode'
>;

/** The automatic access mode for a local turn. */
export function defaultAccessMode(
  entry: AccessModeEntry,
): AgentAccessMode | null {
  const { accessModes = [], defaultAccessMode: agentDefault } = entry;
  if (accessModes.includes('approve-for-me')) return 'approve-for-me';
  if (accessModes.includes('full-access')) return 'full-access';
  if (agentDefault && accessModes.includes(agentDefault)) return agentDefault;
  if (accessModes.includes('ask')) return 'ask';
  return accessModes[0] ?? null;
}
