import { useSyncExternalStore } from 'react';
import {
  orderedAccessModes,
  type AgentAccessMode,
  type AgentId,
} from '@repo/api-contracts';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { accessModeForTurn } from '../domain/agentAccessModes';
import { useAgentCatalog } from '../queries/useAgentCatalog';

const noModes: readonly AgentAccessMode[] = [];
const subscribeWithoutStorage = () => () => {};

export function useAgentAccessMode(input: {
  sessionKey: string;
  agentId: AgentId | null;
  local: boolean;
}): {
  mode: AgentAccessMode | null;
  modes: readonly AgentAccessMode[];
  setMode(mode: AgentAccessMode): void;
} {
  const { accessModes } = useAgentSessionService();
  const storage = input.local ? accessModes : undefined;
  const catalog = useAgentCatalog();
  const entry = input.local
    ? (catalog.data?.agents.find(({ id }) => id === input.agentId) ?? null)
    : null;
  const stored = useSyncExternalStore(
    storage?.subscribe ?? subscribeWithoutStorage,
    () => storage?.read(input.sessionKey) ?? null,
    () => null,
  );
  const modes = entry?.accessModes
    ? orderedAccessModes(entry.accessModes)
    : noModes;
  return {
    mode: accessModeForTurn(stored, entry) ?? null,
    modes,
    setMode(mode) {
      if (modes.includes(mode)) storage?.save(input.sessionKey, mode);
    },
  };
}
