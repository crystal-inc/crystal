import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useConversationService } from '@/features/conversations/context/ConversationContext';
import { useSession } from '@/features/auth/core/hooks/useSession';

export function useAvailableAgentModels() {
  const { aiExecution } = useConversationService();
  const session = useSession();
  const client = useQueryClient();
  const queryKey = [
    'ai',
    'available-agent-models',
    session.status === 'authenticated' ? session.principal.userId : null,
    session.status === 'authenticated' ? session.principal.sessionId : null,
  ];
  return useQuery({
    queryKey,
    queryFn: () => {
      if (!aiExecution) throw new Error('AI_EXECUTION_UNAVAILABLE');
      return aiExecution.discover((discovery) =>
        client.setQueryData(queryKey, discovery),
      );
    },
    enabled: session.status === 'authenticated',
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
