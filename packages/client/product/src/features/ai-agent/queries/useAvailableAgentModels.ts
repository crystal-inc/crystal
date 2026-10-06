import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConversationService } from '@/features/conversations/context/ConversationContext';
import { useSession } from '@/features/auth/core/hooks/useSession';
import type { BrowserAuthPrincipal } from '@/features/auth/authSession';

export function agentModelsQueryKey(
  principal: Pick<BrowserAuthPrincipal, 'userId' | 'sessionId'> | null,
) {
  return [
    'ai',
    'available-agent-models',
    principal?.userId ?? null,
    principal?.sessionId ?? null,
  ];
}

export function useAvailableAgentModels({
  refresh = true,
}: { refresh?: boolean } = {}) {
  const { aiExecution } = useConversationService();
  const session = useSession();
  const client = useQueryClient();
  const queryKey = agentModelsQueryKey(
    session.status === 'authenticated' ? session.principal : null,
  );
  return useQuery({
    queryKey,
    queryFn: () => {
      if (!aiExecution) throw new Error('AI_EXECUTION_UNAVAILABLE');
      return aiExecution.discover((discovery) =>
        client.setQueryData(queryKey, discovery),
      );
    },
    enabled: session.status === 'authenticated',
    refetchInterval: refresh ? 60_000 : false,
    refetchOnWindowFocus: refresh,
  });
}
