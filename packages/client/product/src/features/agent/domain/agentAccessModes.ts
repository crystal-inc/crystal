import type { AgentAccessMode, AgentCatalogEntry } from '@repo/api-contracts';

export { AGENT_ACCESS_MODE_LABELS } from '@/features/ai-agent/domain/aiNotices';

type AccessModeEntry = Pick<
  AgentCatalogEntry,
  'accessModes' | 'defaultAccessMode'
>;

/** A new conversation starts at full access when the agent offers it. */
export function defaultAccessMode(
  entry: AccessModeEntry,
): AgentAccessMode | null {
  const { accessModes = [], defaultAccessMode: agentDefault } = entry;
  if (accessModes.includes('full-access')) return 'full-access';
  if (agentDefault && accessModes.includes(agentDefault)) return agentDefault;
  return accessModes[0] ?? null;
}

/** Keep the current mode when offered, otherwise prefer an approval mode. */
export function accessModeAfterSwitch(
  current: AgentAccessMode,
  next: AccessModeEntry,
): AgentAccessMode | null {
  const modes = next.accessModes ?? [];
  if (modes.includes(current)) return current;
  if (modes.includes('ask')) return 'ask';
  return modes.find((mode) => mode !== 'full-access') ?? modes[0] ?? null;
}

/** Resolve the conversation's preference against the modes the agent offers now. */
export function accessModeForTurn(
  stored: AgentAccessMode | null,
  entry: AccessModeEntry | null,
): AgentAccessMode | undefined {
  if (!entry) return undefined;
  return (
    (stored
      ? accessModeAfterSwitch(stored, entry)
      : defaultAccessMode(entry)) ?? undefined
  );
}
