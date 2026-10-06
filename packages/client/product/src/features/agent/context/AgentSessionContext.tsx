import { createContext, use, type ReactNode } from 'react';
import type { AgentSessionService } from '../application/agentSessionService';

const AgentSessionContext = createContext<AgentSessionService | null>(null);

export function AgentSessionProvider({ service, children }: { service: AgentSessionService; children: ReactNode }) {
  return <AgentSessionContext value={service}>{children}</AgentSessionContext>;
}

export function useAgentSessionService(): AgentSessionService {
  const service = use(AgentSessionContext);
  if (!service) throw new Error('useAgentSessionService must be used within <AgentSessionProvider>');
  return service;
}
