import { useQuery } from '@tanstack/react-query';
import { useConversationService } from '@/features/conversations/context/ConversationContext';
import { useSession } from '@/features/auth/core/hooks/useSession';

export function useAvailableAgentModels() {
  const { aiExecution } = useConversationService();
  const session = useSession();
  return useQuery({
    queryKey: [
      'ai',
      'available-agent-models',
      session.status === 'authenticated' ? session.principal.userId : null,
      session.status === 'authenticated' ? session.principal.sessionId : null,
    ],
    queryFn: () => {
      if (!aiExecution) throw new Error('AI_EXECUTION_UNAVAILABLE');
      return aiExecution.discover();
    },
    enabled: session.status === 'authenticated',
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}
