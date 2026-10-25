import { createContext, use, type ReactNode } from 'react';
import type { AgentSessionService } from '../application/agentSessionService';

const AgentSessionContext = createContext<AgentSessionService | null>(null);

export function AgentSessionProvider({
  service,
  children,
}: {
  service?: AgentSessionService | null;
  children: ReactNode;
}) {
  return (
    <AgentSessionContext value={service ?? null}>
      {children}
    </AgentSessionContext>
  );
}

export function useAgentSessionService(): AgentSessionService {
  const service = useOptionalAgentSessionService();
  if (!service)
    throw new Error(
      'useAgentSessionService must be used within <AgentSessionProvider>',
    );
  return service;
}

/** Canvas surfaces also run without the application-owned agent service. */
export function useOptionalAgentSessionService(): AgentSessionService | null {
  return use(AgentSessionContext);
}
